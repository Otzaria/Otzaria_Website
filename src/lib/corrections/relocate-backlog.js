/**
 * איתור מחדש, במגבלות חישוב גדולות, של דיווחים שנשארו בתור הידני כי איתור השורה נעצר במגבלת חישוב
 * (scripts/relocate-corrections-backlog.mjs). אותם כללי הכרעה בדיוק כמו ב-worker (resolver.js, already-applied.js) — רק
 * LOCATE_RULE.maxWork ותקרת המיזוג גדולות יותר. רץ אך ורק בתהליך נפרד: המגבלות בתוך האתר אינן משתנות.
 *
 * לכל דיווח פתוח ופנוי (backlogFilter):
 * - close — "כבר תוקן" ודאי (isExactlyApplied): נסגר באותו עדכון כמו ב-worker (alreadyAppliedUpdate), בלי מייל.
 * - send  — השורה אותרה ביחידות (USABLE_STATUSES): נשלח לשירות הבדיקה, והמקור שאותר נשמר ב-resolvedSource עם prelocated.
 *   התפיסה (prepareVerify ב-worker.js) משתמשת בו רק כל עוד הקובץ ב-main הוא אותו blob, ואחרת מאתרת מחדש במגבלות הרגילות.
 *   אישור של השירות מתפרסם רק כ-PR (packagePublishMode).
 * - left  — כל השאר: בלי שום כתיבה.
 * כשהאיתור הרגיל נכשל (source_changed / selection_not_found, בלי בחירה ידנית של מתנדב) יש עוד שני כללים, של הסקריפט בלבד
 * (secondChance): moved_applied — השורה המוצעת כלשונה נמצאת פעם אחת בקובץ במקום אחר, והמקורית אינה בקובץ: האיתור הרגיל
 * רץ שוב באותו מקום, והסגירה רק לפי isExactlyApplied (אותו כלל בדיוק); reshaped — הפסקה אוחדה עם שכנתה או פוצלה
 * (matchReshapedLines): נשלח לשירות, PR בלבד.
 * כל כתיבה מותנית ב-generation ובהצעה שנקראו ובכל תנאי הבחירה, כך שדיווח שמתנדב לקח בינתיים נשאר כמו שהוא.
 * ביטול: --revert --run <id> — רק דיווחים שלא השתנו מאז (generation).
 */
import { openSync, writeSync, closeSync } from 'node:fs';
import ErrorReport from '../../models/ErrorReport.js';
import CorrectionEvent from '../../models/CorrectionEvent.js';
import { createRepoClient } from '../dicta/github-api.js';
import { createGitSource } from './git-source.js';
import { ByteLru } from './lru.js';
import { resolveSource, matchReshapedLines, USABLE_STATUSES } from './resolver.js';
import { splitSourceLines } from './source-text.js';
import { extractLineContext } from './unified-diff.js';
import { isExactlyApplied } from './already-applied.js';
import { locateLimits } from './locate-edit.js';
import { computeNewLine } from './payload.js';
import { newId, logEvent, currentRevisionOf, resubmitToServiceUpdate, alreadyAppliedUpdate, alreadyAppliedMessage } from './store.js';
import { backlogFilter, proposalStatus, applyRefusal, restClosed, EXIT } from './resubmit-backlog.js';
import { cancelActiveJobs } from './worker.js';
import { loadCorrectionsConfig } from './runtime.js';

export const RELOCATE_SCRIPT = 'relocate-corrections-backlog';
export const RELOCATE_ACTOR = Object.freeze({ kind: 'system' });
export const RELOCATE_REASONS = Object.freeze(['source_changed', 'source_not_found', 'already_fixed_unverified', 'source_changed_after_approval', 'service_conflict']);
/**
 * --include-pr-closed: גם דיווחים שה-PR שלהם נסגר והשורה השתנתה מאז (source_changed_after_pr_close), שהפרסום שלהם מסומן
 * failed ולכן אינם בתור הרגיל של הסקריפט. לא pr_closed_not_absorbed (מנהל הספרייה סגר את ה-PR — הכרעה של אדם), ולא
 * דיווח בהמתנה מכוונת (publish.hold).
 */
export const PR_CLOSED_REASONS = Object.freeze(['source_changed_after_pr_close']);
// האישור שממנו נפתח ה-PR (של השירות או של מתנדב) נשאר רשום בדיווח כזה, ולכן אינו תנאי; ר' ההגבלה על שליחה ב-relocateBacklog
const prClosedFilter = () => {
  const { 'approval.authority': _authority, ...rest } = backlogFilter({ reasons: PR_CLOSED_REASONS });
  return { ...rest, 'publish.status': 'failed', 'publish.hold': null };
};
/** מגבלות ההרצה: אלה שבהן נמדדה ההדמיה מ-15.12.2026 (maxCells — גם תקרת המיזוג, 4 בתים לתא). */
export const RELOCATE_LIMITS = Object.freeze({ maxWork: 400_000_000, maxPostings: 5_000_000, maxCells: 30_000_000, maxScan: 400_000_000 });
/** קובץ גדול מזה אינו נטען (האינדקס שלו שוקל פי כמה ממנו) — הדיווח נשאר כמו שהוא. */
export const MAX_FILE_BYTES = 25_000_000;
const CACHE_BYTES = 48 * 1024 * 1024;
const FIELDS = '_id reportId workflowGeneration currentRevision proposals state status closedAt resolvedAt closeReason assignedTo manual verification approval publish '
  + 'sourceFolder sourceHint filePath location bookTitle reportKind createdAt';

const count = (obj, key) => { obj[key] = (obj[key] || 0) + 1; };
const isTransient = (err) => !err?.status || err.status === 429 || err.status >= 500;
async function retrying(fn, delayMs) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= 3 || err?.code === 'FILE_TOO_LARGE' || !isTransient(err)) throw err;
      await new Promise((resolve) => setTimeout(resolve, delayMs * attempt));
    }
  }
}
async function gateClosed(isRestClosed) {
  try {
    return Boolean(await isRestClosed());
  } catch {
    return true; // נכשל-סגור
  }
}

/** מקור הקבצים של ההרצה: כל הדיווחים מול אותו קומיט של main, וקובץ גדול מדי נעצר לפני ההורדה. */
function runGitSource(config, deps, maxFileBytes) {
  const client = createRepoClient({ repo: config.source.repo, token: config.source.token || null, fetchImpl: deps.githubFetch || fetch, timeoutMs: 30_000 });
  const git = createGitSource({ client, ref: config.source.ref, cache: new ByteLru(CACHE_BYTES) });
  let head = null;
  return {
    ...git,
    async getHead() {
      head ??= await git.getHead();
      return head;
    },
    async getFile(path, commitSha) {
      const cut = path.lastIndexOf('/');
      const entry = (await git.listDir(path.slice(0, cut), commitSha))?.find((e) => e.name === path.slice(cut + 1) && e.type === 'file');
      if (entry?.size > maxFileBytes) throw Object.assign(new Error('file too large'), { code: 'FILE_TOO_LARGE' });
      return git.getFile(path, commitSha);
    },
  };
}

const NOT_LOCATED = new Set(['source_changed', 'selection_not_found']);

/**
 * הכללים הנוספים של הסקריפט, רק כשהאיתור הרגיל נכשל ורק בלי בחירה ידנית של מתנדב. @returns {Promise<object|null>} מקור חדש
 * (עם relocateRule), או null — והמקור הקודם נשאר.
 */
export async function secondChance({ report, rev, source, git, config, limits }) {
  if (!NOT_LOCATED.has(source?.status) || rev?.targetPath || !source.path || !source.commitSha) return null;
  const proposed = computeNewLine(rev);
  if (typeof proposed !== 'string' || /[\r\n]/.test(proposed)) return null;
  const file = await git.getFile(source.path, source.commitSha);
  if (!file || file.lossy || file.blobSha !== source.blobSha) return null;
  const parsed = splitSourceLines(file.content);
  const texts = parsed.lines.map((l) => l.text);
  const noBom = (s) => (parsed.bom && s.startsWith('\ufeff') ? s.slice(1) : s);
  const orig = noBom(rev.originalLine);
  const target = noBom(proposed);
  const at = texts.indexOf(target);
  if (at !== -1) {
    // השורה המוצעת בקובץ: רק "כבר תוקן" (אותו איתור, במקום שבו היא נמצאת) — לעולם לא שליחה
    if (texts.indexOf(target, at + 1) !== -1 || texts.includes(orig)) return null;
    const moved = await resolveSource({
      report: { ...report, location: { ...report.location, lineIndex: at } }, revision: rev, gitSource: git, source: config.source, contextLines: config.diffContextLines, limits,
    });
    const same = moved.path === source.path && moved.blobSha === source.blobSha;
    return same && isExactlyApplied(moved, rev) ? { ...moved, relocateRule: 'moved_applied' } : null;
  }
  const m = matchReshapedLines(texts, orig, target, report.location?.lineIndex ?? null, limits);
  if (!m) return null;
  return {
    ...source, status: m.status, reason: m.status, lineIndex: m.lineIndex, currentLine: m.currentLine, match: m.match, candidates: [], occurrences: null, located: null,
    matchBasis: m.matchBasis, rebasedNewLine: m.rebasedNewLine, editApplied: false, relocateRule: `reshaped_${m.reshape}`,
    context: extractLineContext(parsed, m.lineIndex, config.diffContextLines),
  };
}

/** ההכרעה לדיווח אחד — אותם תנאים ובאותו סדר כמו prepareVerify. */
export function relocateAction(source, rev) {
  if (USABLE_STATUSES.has(source?.status)) return 'send';
  return isExactlyApplied(source, rev) ? 'close' : 'left';
}

const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o?.[k] ?? null]));
const VERIFICATION_FIELDS = ['status', 'requestId', 'requestedScope', 'attempts', 'lastError', 'lastErrorClass'];
/** מה ששני המעברים דורסים, לביטול. בלי פרטים אישיים ובלי טקסט. */
const snapshot = (r) => ({
  top: pick(r, ['state', 'status', 'closedAt', 'resolvedAt', 'closeReason']),
  manual: pick(r.manual, ['status', 'handoffReason', 'queuedAt']),
  verification: pick(r.verification, VERIFICATION_FIELDS),
  approval: { authority: r.approval?.authority ?? 'none', scope: r.approval?.scope ?? 'none', changeId: r.approval?.changeId ?? null },
  publish: pick(r.publish, ['status', 'conflictReason']),
});

/**
 * @param {object} args
 * @param {object} args.config הגדרות התיקונים (loadCorrectionsConfig)
 * @param {string[]} [args.reasons] תת-קבוצה של RELOCATE_REASONS
 * @param {string[]} [args.exclude] מזהי דיווחים שההרצה אינה נוגעת בהם
 * @param {boolean} [args.canSend] false — שירות הבדיקה כבוי/מושהה: סגירות בלבד
 * @param {(row:object) => void} [args.onRow] שורה לכל דיווח; חריגה עוצרת את ההרצה
 * @param {{githubFetch?:Function, retryDelayMs?:number, limits?:object, maxFileBytes?:number, hooks?:{beforeWrite?:Function}}} [args.deps]
 */
export async function relocateBacklog({ config, apply = false, reasons = RELOCATE_REASONS, includePrClosed = false, exclude = [], canSend = true, now = new Date(), runId = null, isRestClosed = null, texts = false, onRow = null, deps = {} }) {
  const limits = locateLimits(deps.limits ?? RELOCATE_LIMITS);
  const filter = includePrClosed
    ? { $or: [backlogFilter({ reasons }), prClosedFilter()], reportKind: { $ne: 'link_target' } }
    : { ...backlogFilter({ reasons }), reportKind: { $ne: 'link_target' } };
  // לפי ספר: דיווחים על אותו קובץ ברצף קוראים אותו פעם אחת
  const found = await ErrorReport.find(filter).select(FIELDS).sort({ sourceFolder: 1, filePath: 1, bookTitle: 1, _id: 1 }).lean();
  const excluded = new Set(exclude.map(String));
  const result = {
    apply, runId, mainSha: null, limits: { ...limits }, candidates: found.length, skipped: {}, actions: { close: 0, send: 0, left: 0 }, leftBy: {},
    byRule: {}, written: { closed: 0, sent: 0 }, sendNotAllowed: 0, raced: 0, errors: 0, errorSamples: [], maxReportMs: 0, stoppedForRest: false,
  };
  const git = runGitSource(config, deps, deps.maxFileBytes ?? MAX_FILE_BYTES);
  for (const r of found) {
    const rev = currentRevisionOf(r);
    const skip = excluded.has(String(r._id)) ? 'excluded' : proposalStatus(r) === 'ok' ? null : proposalStatus(r);
    if (skip) {
      count(result.skipped, skip);
      continue;
    }
    const started = performance.now();
    let source;
    try {
      source = await retrying(() => resolveSource({
        report: r, revision: rev, gitSource: git, source: config.source, contextLines: config.diffContextLines, limits,
        override: rev.targetPath ? { path: rev.targetPath, lineIndex: rev.targetLineIndex, expectedLine: rev.originalLine } : null,
      }), deps.retryDelayMs ?? 2000);
      const second = await retrying(() => secondChance({ report: r, rev, source, git, config, limits }), deps.retryDelayMs ?? 2000);
      if (second) source = second;
    } catch (err) {
      if (err?.code === 'FILE_TOO_LARGE') count(result.skipped, 'file_too_large');
      else {
        result.errors += 1;
        if (result.errorSamples.length < 5) result.errorSamples.push({ id: String(r._id), error: err?.status ? `github_${err.status}` : String(err?.message || err).slice(0, 120) });
      }
      continue;
    }
    const ms = Math.round(performance.now() - started);
    result.maxReportMs = Math.max(result.maxReportMs, ms);
    result.mainSha = source.commitSha ?? result.mainSha;
    // שליחה לשירות מבטלת את האישור הקיים: אישור של מתנדב אינו נזרק בהרצה אוטומטית — רק נסגר כשהתיקון כבר בספרייה
    const wanted = relocateAction(source, rev);
    const action = wanted === 'send' && r.approval?.authority === 'volunteer' ? 'left' : wanted;
    result.actions[action] += 1;
    if (source.relocateRule && action !== 'left') count(result.byRule, source.relocateRule);
    if (action === 'left') count(result.leftBy, `${source.status}${source.located ? `:${source.located.reason}` : ''}`);
    const row = {
      id: String(r._id), action, written: null, fromGeneration: r.workflowGeneration, toGeneration: null, handoffReason: r.manual?.handoffReason ?? null,
      status: source.status, matchBasis: source.matchBasis ?? null, rule: source.relocateRule ?? null, pathMatch: source.pathMatch ?? null, located: source.located?.reason ?? null,
      path: source.path, lineIndex: source.lineIndex, blobSha: source.blobSha, commitSha: source.commitSha, ms,
      // טקסט ספרים בלבד (--texts), לבדיקה ידנית של הסגירות לפני --apply
      ...(texts && action !== 'left' ? { original: rev.originalLine, proposed: computeNewLine(rev), current: source.currentLine, newLine: source.rebasedNewLine ?? null } : {}),
    };
    if (apply && action !== 'left') {
      if (isRestClosed && (await gateClosed(isRestClosed))) {
        result.stoppedForRest = true;
        break;
      }
      if (action === 'send' && !canSend) {
        result.sendNotAllowed += 1;
        row.written = 'send_not_allowed';
      } else {
        try {
          if (deps.hooks?.beforeWrite) await deps.hooks.beforeWrite(r, action);
          row.toGeneration = await write({ r, rev, source, action, filter, config, now, runId, limits });
          row.written = row.toGeneration === null ? 'raced' : 'yes';
          if (row.toGeneration === null) result.raced += 1;
          else result.written[action === 'close' ? 'closed' : 'sent'] += 1;
        } catch (err) {
          result.errors += 1;
          if (result.errorSamples.length < 5) result.errorSamples.push({ id: String(r._id), error: String(err?.message || err).slice(0, 120) });
          row.written = 'error';
        }
      }
    }
    onRow?.(row);
  }
  return result;
}

/** המעבר עצמו: עדכון אטומי יחיד, ואירוע ביומן עם המצב הקודם. @returns {Promise<number|null>} ה-generation החדש, או null כשהדיווח השתנה */
async function write({ r, rev, source, action, filter, config, now, runId, limits }) {
  const decisionId = action === 'close' ? newId('dec') : null;
  const next = r.workflowGeneration + 1;
  const base = action === 'close'
    ? alreadyAppliedUpdate({ revision: rev.revision, generation: r.workflowGeneration, now, decisionId, message: alreadyAppliedMessage(source) })
    : resubmitToServiceUpdate(config);
  const resolvedSource = { ...source, generation: next, resolvedAt: now, ...(action === 'send' ? { prelocated: true } : {}) };
  const updated = await ErrorReport.findOneAndUpdate(
    { ...filter, _id: r._id, workflowGeneration: r.workflowGeneration, currentRevision: r.currentRevision },
    { ...base, $set: { ...base.$set, resolvedSource } },
    { returnDocument: 'after' },
  ).select('workflowGeneration verification.requestId').lean();
  if (!updated) return null;
  await logEvent(r._id, action === 'close' ? 'closed_already_fixed' : 'resubmitted_to_service', RELOCATE_ACTOR, updated.workflowGeneration, {
    script: RELOCATE_SCRIPT, relocateRun: runId, action, fromGeneration: r.workflowGeneration, before: snapshot(r), decisionId,
    ...(action === 'close' ? { reason: 'source_already_applied' } : { requestId: updated.verification?.requestId ?? null, handoffReason: r.manual?.handoffReason ?? null }),
    path: source.path, lineIndex: source.lineIndex, blobSha: source.blobSha, matchBasis: source.matchBasis ?? null, rule: source.relocateRule ?? null, maxWork: limits.maxWork,
  });
  return updated.workflowGeneration;
}

/** ביטול הרצה אחת: כל דיווח שלא השתנה מאז (generation) ושאף מתנדב אינו מחזיק חוזר לתור הידני כמו שהיה. */
export async function revertRelocateRun({ runId, apply = false, isRestClosed = null }) {
  const events = await CorrectionEvent.find({ 'data.script': RELOCATE_SCRIPT, 'data.relocateRun': runId, 'data.before': { $exists: true } }).sort({ _id: 1 }).lean();
  const result = { apply, runId, events: events.length, revertible: { close: 0, send: 0 }, reverted: { close: 0, send: 0 }, skippedChanged: 0, stoppedForRest: false };
  for (const ev of events) {
    const { action, before, decisionId } = ev.data;
    const match = { _id: ev.report, workflowGeneration: ev.generation, 'manual.status': { $ne: 'claimed' } };
    if (!(await ErrorReport.exists(match))) {
      result.skippedChanged += 1;
      continue;
    }
    result.revertible[action] += 1;
    if (!apply) continue;
    if (isRestClosed && (await gateClosed(isRestClosed))) {
      result.stoppedForRest = true;
      break;
    }
    const set = { ...before.top, resolvedSource: null, assignedTo: null, 'dispatch.verify': false, 'verification.activeJob': null };
    for (const part of ['manual', 'verification', 'approval', 'publish']) for (const [k, v] of Object.entries(before[part])) set[`${part}.${k}`] = v;
    const updated = await ErrorReport.findOneAndUpdate(match, {
      $set: set, $inc: { workflowGeneration: 1 }, ...(decisionId ? { $pull: { decisions: { decisionId } } } : {}),
    }, { returnDocument: 'after' }).select('workflowGeneration').lean();
    if (!updated) {
      result.skippedChanged += 1;
      continue;
    }
    if (action === 'send') await cancelActiveJobs(ev.report, 'verify', 'relocate_reverted', updated.workflowGeneration);
    result.reverted[action] += 1;
    await logEvent(ev.report, 'migration_reverted', RELOCATE_ACTOR, updated.workflowGeneration, { script: RELOCATE_SCRIPT, relocateRun: runId, action });
  }
  return result;
}

// ---------------------------------------------------------------- CLI

const ID_RE = /^[0-9a-f]{24}$/;
const RUN_RE = /^relocate-\d{8}T\d{6}Z$/;
export const relocateRunId = (now = new Date()) => `relocate-${now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`;

export const USAGE = [
  'שימוש: node scripts/relocate-corrections-backlog.mjs [--apply] [--reason R]... [--include-pr-closed] [--exclude <id>]... [--log <file.jsonl>] [--texts]',
  '       node scripts/relocate-corrections-backlog.mjs --revert --run <runId> [--apply]',
  '  בלי --apply: dry-run — שום כתיבה למסד.',
  `  --reason R    רק סיבת העברה זו (אפשר כמה פעמים): ${RELOCATE_REASONS.join(', ')}`,
  `  --include-pr-closed  גם ${PR_CLOSED_REASONS.join(', ')}: ה-PR נסגר והשורה השתנתה מאז (פרסום שנכשל; לא בהמתנה מכוונת)`,
  '  --exclude ID  דיווח שההרצה אינה נוגעת בו (אפשר כמה פעמים)',
  '  --log F       שורת JSON לכל דיווח שנבדק (נוספת לסוף הקובץ), גם ב-dry-run; בלי פרטים אישיים',
  '  --texts       עם --log: גם השורה המקורית, המוצעת והנוכחית — לבדיקה ידנית',
  '  --revert      ביטול הרצה: דיווחים שלא השתנו מאז חוזרים לתור הידני',
  'קודי יציאה: 0 הצלחה; 1 שגיאות (הרצה חוזרת משלימה); 2 ארגומנטים שגויים; 3 סירוב או עצירה — שבת/יו"ט (גם ב-dry-run).',
].join('\n');

export function parseRelocateArgs(argv) {
  const opts = { apply: false, revert: false, run: null, reasons: [], includePrClosed: false, exclude: [], log: null, texts: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const raw = String(argv[i]);
    const eq = raw.startsWith('--') ? raw.indexOf('=') : -1;
    const name = eq === -1 ? raw : raw.slice(0, eq);
    const value = () => (eq === -1 ? argv[++i] : raw.slice(eq + 1));
    if (['--apply', '--revert', '--texts', '--help', '--include-pr-closed'].includes(name)) {
      if (eq !== -1) return { error: `${name} אינו מקבל ערך` };
      if (name === '--include-pr-closed') opts.includePrClosed = true;
      else opts[name.slice(2)] = true;
    } else if (name === '--run') {
      opts.run = value() ?? '';
      if (!RUN_RE.test(opts.run)) return { error: '--run דורש מזהה הרצה (relocate-YYYYMMDDTHHMMSSZ)' };
    } else if (name === '--reason') {
      const v = value();
      if (!RELOCATE_REASONS.includes(v)) return { error: `--reason: אחד מ-${RELOCATE_REASONS.join(', ')}` };
      opts.reasons.push(v);
    } else if (name === '--exclude') {
      const v = value() ?? '';
      if (!ID_RE.test(v)) return { error: '--exclude דורש מזהה דיווח (24 תווים הקסדצימליים)' };
      opts.exclude.push(v);
    } else if (name === '--log') {
      opts.log = value();
      if (!opts.log || opts.log.startsWith('-')) return { error: '--log דורש נתיב קובץ' };
    } else return { error: `ארגומנט לא מוכר: ${raw}` };
  }
  if (opts.revert !== Boolean(opts.run)) return { error: '--revert ו---run באים יחד' };
  if (opts.revert && (opts.reasons.length || opts.includePrClosed || opts.exclude.length || opts.log || opts.texts)) return { error: '--revert מקבל רק --run ו---apply' };
  if (opts.texts && !opts.log) return { error: '--texts רק עם --log' };
  return opts;
}

/** @returns {Promise<number>} קוד היציאה (EXIT). deps: connect/disconnect, ולבדיקות: env, loadConfig, isRestClosed, githubFetch, now, out, err */
export async function runRelocateCli(argv, deps = {}) {
  const out = deps.out || ((s) => console.log(s));
  const errOut = deps.err || ((s) => console.error(s));
  const opts = parseRelocateArgs(argv);
  if (opts.error) {
    errOut(opts.error);
    errOut(USAGE);
    return EXIT.USAGE;
  }
  if (opts.help) {
    out(USAGE);
    return EXIT.OK;
  }
  const isRestClosed = () => gateClosed(deps.isRestClosed || (() => restClosed()));
  if (await isRestClosed()) {
    errOut('שבת/יום טוב — הסקריפט אינו רץ. יש להריץ אחרי סוף חלון המנוחה.');
    return EXIT.REFUSED;
  }
  let fd = null;
  if (deps.connect) await deps.connect();
  try {
    let res;
    if (opts.revert) res = await revertRelocateRun({ runId: opts.run, apply: opts.apply, isRestClosed });
    else {
      const config = await (deps.loadConfig || loadCorrectionsConfig)(deps.env || process.env);
      const refusal = applyRefusal(config);
      if (refusal) errOut(`אזהרה: ${refusal.message} דיווחים שאותרו לא יישלחו; סגירות "כבר תוקן" כרגיל.`);
      if (opts.log) {
        try {
          fd = openSync(opts.log, 'a', 0o600);
        } catch (err) {
          errOut(`לא ניתן לפתוח את קובץ היומן ${opts.log}: ${err?.code || err?.message}`);
          return EXIT.USAGE;
        }
      }
      const now = deps.now ? deps.now() : new Date();
      const runId = opts.apply ? relocateRunId(now) : null;
      // לפני הכתיבה הראשונה: גם הרצה שנקטעה ניתנת לביטול
      if (runId) out(`מזהה ההרצה: ${runId} (ביטול: --revert --run ${runId} --apply)`);
      res = await relocateBacklog({
        config, apply: opts.apply, reasons: opts.reasons.length ? opts.reasons : undefined, includePrClosed: opts.includePrClosed, exclude: opts.exclude, canSend: !refusal, now, runId, isRestClosed, texts: opts.texts,
        onRow: fd === null ? null : (row) => writeSync(fd, `${JSON.stringify({ run: runId, ...row })}\n`),
        deps: { githubFetch: deps.githubFetch, retryDelayMs: deps.retryDelayMs },
      });
    }
    out(JSON.stringify({ ...res, peakMemoryMb: Math.round(process.resourceUsage().maxRSS / 1024) }, null, 2));
    if (!opts.apply) out('dry-run בלבד. להחלה: --apply');
    if (res.stoppedForRest) {
      errOut('ההרצה נעצרה: התחיל חלון שבת/יום טוב. הרצה חוזרת ממשיכה.');
      return EXIT.REFUSED;
    }
    return res.errors ? EXIT.ERRORS : EXIT.OK;
  } finally {
    if (fd !== null) closeSync(fd);
    if (deps.disconnect) await deps.disconnect();
  }
}
