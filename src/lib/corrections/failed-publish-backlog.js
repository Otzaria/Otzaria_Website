/**
 * סקריפט חד-פעמי (scripts/resolve-corrections-failed-publish.mjs) לדיווחים שמתנדב אישר והפרסום שלהם נכשל, רובם אחרי
 * שמנהל הספרייה סגר את ה-PR בלי מיזוג (חקירת 27.11.2026: investigation/failed-publish-20261127, סעיף 4). סוג א (נקלט
 * לפי כלל האתר בתקציב חישוב גדול יותר) מטופל ב-migrate-corrections-closed-prs; סוג ה — לאדם. כאן:
 * - B (ב): מנהל הספרייה דחה → closed_rejected, והערתו ב-PR היא הנימוק.
 * - C (ג): נקלט חלקית לפי מנהל הספרייה → closed_manual.
 * - D (ד): נקלט לפי מנהל הספרייה, ושלב האיתור של האתר לא הכריע → closed_published עם closeReason נפרד, רק כש: ההערה
 *   אומרת "נקלט"; כל קומיט שהיא מצטטת נמצא בהיסטוריה של main ונגע בקובץ; השורה המעוגנת נושאת את התיקון; והנוסח
 *   השגוי אינו בשום מקום בקובץ.
 * - X: הקובץ ענק (422) והתיקון כבר ב-main → סגירה ידנית "כבר תוקן במקור" (אותן בדיקות שורה ונוסח).
 * - F (ו): פרסום מחדש במסלול הפרסום של האתר, כמו "אישור" של מתנדב: חבילת שינוי חדשה מ-main, והאישור המקורי נשמר —
 *   רק כשהבודק של האתר מעגן את השורה, הנוסח המקורי עומד בה, וה-resolver מאתר אותה שורה.
 * - G (ז, רק עם --class G): הקבצים הענקיים שהתיקון שלהם הוחל מחוץ ל-API (ענף corrections/local-fixes-20261127, PR למנהל
 *   הספרייה) → closed_published, רק אחרי שה-PR מוזג: אותן בדיקות שורה ונוסח כמו ב-D, בלי הערה, ובתקציב החישוב הגדול של
 *   סוג א. דיווח שהתיקון שלו עוד לא ב-main מדולג ("ממתין").
 * המזהים (results/buckets.json) הם מועמדים בלבד: כל דיווח עומד שוב בכל התנאים בזמן הריצה, מול main. בכל הסוגים חוץ
 * מ-G ה-SHA של הקובץ ב-main חייב להיות זה שסווג (--classified-at: הקומיט של main שעליו נעשה הסיווג), כמו שהבודק של
 * האתר ממחזר תוצאה רק כשהקובץ לא השתנה; ב-G הקובץ אמור להשתנות (המיזוג), וההכרעה כולה נעשית מחדש מהתוכן.
 * דיווח שאינו עובר מסיבה שדורשת הכרעה אנושית מופיע בפלט ב-needsPerson. כל כתיבה: findOneAndUpdate אחד, מותנה
 * ב-workflowGeneration וב-currentRevision שנקראו ובכל תנאי הבחירה; ביומן הדיווח (CorrectionEvent) עם data.script והמצב
 * הקודם; ובשורה ב---log, ממנה --revert משחזר. אינו שולח מייל ואינו מתזמן שום התראה (לא דרך actions.js, reporter-thanks.js או ה-worker). מסרב בשבת/יו"ט.
 */
import { openSync, writeSync, closeSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import ErrorReport from '../../models/ErrorReport.js';
import ChangePackage from '../../models/ChangePackage.js';
import CorrectionJob from '../../models/CorrectionJob.js';
import { createAbsorptionChecker } from './closed-pr.js';
import { ABSORPTION, editState, lineEdit, originalPresent } from './absorption.js';
import { resolveSource, USABLE_STATUSES } from './resolver.js';
import { computeNewLine } from './payload.js';
import { proposedLineFor } from './unified-diff.js';
import { computeChangeDigest } from './ocj1.js';
import { newId, logEvent } from './store.js';
import { loadCorrectionsConfig } from './runtime.js';
import { EXIT, restClosed } from './resubmit-backlog.js';
import { LOCATE_BUDGETS, loadPathMap } from './closed-pr-migration-cli.js';

export { EXIT };
export const FAILED_PUBLISH_SCRIPT = 'resolve-corrections-failed-publish';
// כמו ב-migration: היומן מציג את הפעולה בשם "סקריפט תחזוקה".
export const SCRIPT_ACTOR = Object.freeze({ kind: 'system' });
const MAINTAINER = 'מנהל הספרייה';
const SCRIPT_NAME = 'סקריפט תחזוקה';

/** הסוגים (סעיף 4 בחקירה) לפי שמות הקבוצות ב-results/buckets.json. */
export const BUCKET_CLASSES = Object.freeze({
  '2a_maint_rejected': 'B',
  '3f_line_changed_maint_rejected': 'B',
  '3b_renamed_original_present_rejected': 'B',
  '3e_line_changed_maint_partial': 'C',
  '4b_uncertain': 'D',
  '3c_renamed_fix_at_line_uncertain': 'D',
  N_large_file_422_fixed: 'X',
  '2b_applied_then_overwritten': 'F',
  '2d_claimed_applied_not_in_main': 'F',
  N_reconcile_net: 'F',
  N_large_file_422: 'G',
});
/** קבוצות שאינן של הסקריפט הזה: א (migration) ו-ה (אדם). */
export const OTHER_BUCKETS = Object.freeze([
  '4a_absorbed_if_budget', '3a_renamed_absorbed_if_budget', '3d_line_changed_maint_applied', '2c_line_fixed_wording_elsewhere',
]);
export const CLASSES = Object.freeze(['B', 'C', 'D', 'X', 'F', 'G']);
/** בלי --class: כל הסוגים חוץ מ-G, שרץ רק במפורש (אחרי מיזוג ה-PR של הקבצים הענקיים). */
export const DEFAULT_CLASSES = Object.freeze(['B', 'C', 'D', 'X', 'F']);
/** מועמדים שהחקירה השאירה לאדם במפורש: 4ב בלי הערת סגירה. */
export const LEFT_FOR_HUMANS = Object.freeze({ '6acf744cb9775d9e1a5d2528': 'no_close_note_left_for_humans' });

// מה מנהל הספרייה כתב בסגירת ה-PR — אותו סיווג כמו בחקירה (scripts/classify_comments.py), לפי נוסח ההערה בלבד.
const NOTE_SHA = /(?<![0-9a-f])[0-9a-f]{9}(?![0-9a-f])/g;
export function classifyCloseNote(body) {
  if (body == null) return 'no_comment';
  const b = String(body).trim();
  if (/^(לא שולב|נדחה|לא נקלט|לא הוחל|לא למזג)/.test(b)) return 'rejected';
  if (/^התיקון "[^"]+" נדחה/.test(b)) return 'partial';
  if (/חלקית|למעט|חוץ מ|בצורה מתוקנת|בניסוח|תוקן ידנית|בלי הרווח הכפול/.test(b)) return 'partial';
  if (/תיקון חלופי/.test(b)) return 'superseded_by_other_pr';
  if (/קומיט מקומי|יידחף ל-main בקרוב|ייכנס ל-main בקרוב/.test(b)) return 'applied_local_commit';
  if (/כבר (ב-main|ב־main|קיים|נקלט)/.test(b)) return 'already_in_main';
  if (/@[\p{L}\p{N}_]+/u.test(b)) return 'other';
  if (/(?<![0-9a-f])[0-9a-f]{9}(?![0-9a-f])/.test(b) && /נקלט|שולב|הוחל|יושם|תוקן/.test(b)) return 'applied_commit';
  if (/(תוקן ושולב|שולב) ב[־-]main/.test(b)) return 'applied_main_nosha';
  return 'other';
}
/** הקומיטים (9 תווים הקסדצימליים) שההערה מצטטת. */
export const citedCommits = (body) => [...new Set(String(body ?? '').match(NOTE_SHA) || [])];
const ABSORBED_NOTES = Object.freeze(['applied_commit', 'applied_local_commit', 'already_in_main', 'applied_main_nosha']);

const PR_CLOSED = ['pr_closed_unmerged'];
/** תנאי כל סוג: שגיאת הפרסום, סוג ההערה, הבדיקות מול main, והמעבר. */
const SPECS = Object.freeze({
  B: { lastErrors: PR_CLOSED, notes: ['rejected'], close: { state: 'closed_rejected', status: 'rejected', closeReason: 'maintainer_rejected_pr', event: 'maintainer_rejected', decision: 'rejected', actorName: MAINTAINER } },
  C: { lastErrors: PR_CLOSED, notes: ['partial'], close: { state: 'closed_manual', status: 'resolved', closeReason: 'maintainer_partially_applied', event: 'maintainer_partially_applied', decision: 'closed_manual', actorName: MAINTAINER } },
  D: {
    lastErrors: PR_CLOSED, notes: ABSORBED_NOTES, commits: true, content: true,
    close: { state: 'closed_published', status: 'resolved', closeReason: 'maintainer_confirmed_absorbed', event: 'maintainer_confirmed_absorbed', decision: 'published', actorName: MAINTAINER, published: true },
  },
  X: {
    lastErrors: ['github_422'], content: true,
    close: { state: 'closed_manual', status: 'resolved', closeReason: 'already_fixed_in_source', event: 'closed_manual', decision: 'closed_manual', actorName: SCRIPT_NAME, message: 'כבר תוקן במקור' },
  },
  F: { lastErrors: ['pr_closed_unmerged', 'reconcile_failed:net'], republish: true },
  // ההכרעה כולה מהתוכן בזמן הריצה (המיזוג משנה את הקובץ), בתקציב החישוב של סוג א (קבצים של 44–62MB)
  G: {
    lastErrors: ['github_422', 'large_file'], content: true, unfenced: true, budget: 'large',
    close: {
      state: 'closed_published', status: 'resolved', closeReason: 'large_file_fix_merged', event: 'large_file_fix_merged', decision: 'published', actorName: SCRIPT_NAME,
      message: 'התיקון הוחל מחוץ ל-API (קובץ גדול מדי) ונמצא ב-main', published: true,
    },
  },
});

// סיבות דילוג שאינן דורשות אדם: כבר טופל או בטיפול, בחירת המפעיל, מצב זמני, או סוג G שממתין למיזוג.
const NO_PERSON = [/^state_/, /^manual_claimed$/, /^has_assignee$/, /^publish_(ready|in_progress|unknown_needs_reconcile|pr_opened|committed|skipped_already_fixed)$/,
  /^excluded$/, /^active_job$/, /^dispatch_pending$/, /^verification_active$/, /^publish_disabled$/, /^fix_not_in_main_yet$/, /^base_unavailable$/];
export const needsPerson = (reason) => !NO_PERSON.some((re) => re.test(reason));

const MAX_LINE = 20_000;
const COMMIT_PAGES = 10;
const COMMITS_PER_PAGE = 100;
const SAMPLE_ERRORS = 5;
const noBom = (s) => (String(s ?? '').startsWith('﻿') ? String(s).slice(1) : String(s ?? ''));
const sha256 = (s) => createHash('sha256').update(String(s), 'utf8').digest('hex');
const get = (obj, dotted) => dotted.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
const count = (obj, key) => { obj[key] = (obj[key] || 0) + 1; };

/**
 * קובץ הקבוצות של החקירה → מועמדים {id, bucket, cls}. קבוצה לא מוכרת — שגיאה (לא מתעלמים בשקט); מזהה בשתי קבוצות — שגיאה.
 * @param {object} buckets {"<קבוצה>": ["<מזהה>", ...]}
 */
export function parseBuckets(buckets) {
  if (!buckets || typeof buckets !== 'object' || Array.isArray(buckets)) throw new Error('קובץ הקבוצות חייב להיות אובייקט JSON של קבוצה → מזהים');
  const seen = new Map();
  const out = [];
  for (const [bucket, ids] of Object.entries(buckets)) {
    const cls = BUCKET_CLASSES[bucket];
    if (!cls && !OTHER_BUCKETS.includes(bucket)) throw new Error(`קבוצה לא מוכרת בקובץ הקבוצות: ${bucket}`);
    if (!Array.isArray(ids) || ids.some((id) => !/^[0-9a-f]{24}$/.test(String(id)))) throw new Error(`מזהים לא תקינים בקבוצה ${bucket}`);
    for (const id of ids) {
      if (seen.has(id)) throw new Error(`המזהה ${id} מופיע בשתי קבוצות (${seen.get(id)}, ${bucket})`);
      seen.set(id, bucket);
      if (cls) out.push({ id: String(id), bucket, cls });
    }
  }
  return out;
}

export function loadBuckets(file) {
  let obj;
  try {
    obj = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`לא ניתן לקרוא את קובץ הקבוצות ${file}: ${err?.code || err?.message}`);
  }
  return parseBuckets(obj);
}

/** תנאי הבחירה (בדיקה ראשונה, עם סיבה): פתוח, בתור הידני בלי מטפל, אושר בידי מתנדב, הפרסום נכשל, ושום דבר לא בדרך. */
function selectionProblem(r, spec) {
  if (!r) return 'not_found';
  if (r.state !== 'open') return `state_${r.state}`;
  if (r.manual?.status !== 'queued') return `manual_${r.manual?.status ?? 'none'}`;
  if (r.manual?.assignee) return 'has_assignee';
  if (r.publish?.status !== 'failed') return `publish_${r.publish?.status ?? 'none'}`;
  if (!spec.lastErrors.includes(r.publish?.lastError)) return 'last_error_mismatch';
  if (r.approval?.authority !== 'volunteer' || r.approval?.scope !== 'technical_and_content') return 'not_volunteer_approved';
  if (r.approval?.revision !== r.currentRevision) return 'revision_changed';
  if (r.dispatch?.publish === true || r.dispatch?.verify === true) return 'dispatch_pending';
  if (['queued', 'in_progress'].includes(r.verification?.status)) return 'verification_active';
  if (!r.publish?.changeId) return 'no_change_package';
  return null;
}

/** תנאי הכתיבה: כל תנאי הבחירה, וה-generation, ה-currentRevision, החבילה, ה-PR והערת הסגירה כפי שנקראו. */
function writeFence(r) {
  return {
    _id: r._id, state: 'open', workflowGeneration: r.workflowGeneration, currentRevision: r.currentRevision,
    'manual.status': 'queued', 'manual.assignee': null,
    'publish.status': 'failed', 'publish.lastError': r.publish.lastError, 'publish.prNumber': r.publish.prNumber ?? null,
    'publish.changeId': r.publish.changeId, 'publish.prCloseComment.body': r.publish.prCloseComment?.body ?? null,
    'approval.authority': 'volunteer', 'approval.scope': 'technical_and_content', 'approval.revision': r.currentRevision,
    'dispatch.publish': { $ne: true }, 'dispatch.verify': { $ne: true }, 'verification.status': { $nin: ['queued', 'in_progress'] },
  };
}

/** המצב הקודם של כל שדה שהמעבר כותב — [נתיב, ערך] (undefined כשהשדה חסר); ממנו --revert משחזר. */
const snapshotOf = (r, set) => Object.keys(set).map((k) => [k, get(r, k)]);

// ערכים בשורת היומן (JSON): Date → {$date}, שדה חסר → {$missing} — כדי שהשחזור יכתוב תאריך ולא מחרוזת, וימחק שדה שלא היה.
const MISSING = Object.freeze({ $missing: true });
const encode = (v) => (v === undefined ? MISSING : v instanceof Date ? { $date: v.toISOString() } : v);
const isTagged = (v, key) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 1 && Object.hasOwn(v, key);
const decode = (v) => (isTagged(v, '$date') && typeof v.$date === 'string' ? new Date(v.$date) : v);

/**
 * בדיקה מחדש של מועמד אחד מול main בזמן הריצה. מחזיר {ok:true, ...} או {ok:false, reason}.
 * @param {object} ctx {checker, head, classifiedAt, pathMap, packages, config, commits}
 */
async function qualify(r, c, ctx) {
  const no = (reason, extra = {}) => ({ ok: false, reason, ...extra });
  if (Object.hasOwn(LEFT_FOR_HUMANS, c.id)) return no(LEFT_FOR_HUMANS[c.id]);
  const spec = SPECS[c.cls];
  const problem = selectionProblem(r, spec);
  if (problem) return no(problem);
  if (await CorrectionJob.exists({ report: r._id, status: { $in: ['pending', 'leased'] } })) return no('active_job');
  let note = null;
  let noteCategory = null;
  if (spec.notes) {
    note = r.publish?.prCloseComment?.body ?? null;
    if (!note) return no('no_close_note');
    noteCategory = classifyCloseNote(note);
    if (!spec.notes.includes(noteCategory)) return no(`note_${noteCategory}`, { noteCategory });
  }
  const checker = ctx.checkerFor(spec);
  const head = (await checker.head()).commitSha;
  const found = await checker.change(r, ctx.packages);
  if (found.error) return no(`change_${found.error}`);
  if (found.from !== 'package' || !found.baseBlobSha) return no('no_change_package');
  // הקובץ: נתיב החבילה, או הנתיב החדש של ספר שהועבר (רק כשהישן חסר ב-main)
  let path = found.path;
  let renamedFrom = null;
  let blobSha = await checker.fileShaAt(path, head);
  if (!blobSha && ctx.pathMap?.has(path)) {
    renamedFrom = path;
    path = ctx.pathMap.get(path);
    blobSha = await checker.fileShaAt(path, head);
  }
  if (!blobSha) return no('target_missing', { path });
  let classifiedSha = null;
  if (!spec.unfenced) {
    classifiedSha = await checker.fileShaAt(path, ctx.classifiedAt);
    if (!classifiedSha) return no('missing_at_classified_commit', { path });
    if (blobSha !== classifiedSha) return no('file_changed_since_classification', { path });
    // הבדיקה השמורה בדיווח (מעקב ה-PR / migration), כשנעשתה על אותו קומיט — חייבת להיות על אותו קובץ
    const ac = r.publish?.absorptionCheck;
    if (ac?.mainSha === ctx.classifiedAt && ac.path === path && ac.blobSha && ac.blobSha !== classifiedSha) return no('classification_mismatch', { path });
  }
  const evidence = { path, renamedFrom, blobSha, mainSha: head, noteCategory, noteSha256: note ? sha256(note) : null };

  if (spec.commits) {
    const commits = [];
    for (const cited of citedCommits(note)) {
      const full = await commitInMainTouching(ctx, cited, [path, renamedFrom].filter(Boolean));
      if (!full) return no('cited_commit_not_verified', { path, commit: cited });
      commits.push(full);
    }
    if (noteCategory === 'applied_commit' && !commits.length) return no('cited_commit_missing', { path });
    evidence.commits = commits;
  }

  if (spec.content) {
    const ruled = await ruleAt(checker, found, path, blobSha, ctx);
    if (ruled.error) return no(ruled.error, { path });
    const { v, file } = ruled;
    Object.assign(evidence, { rule: `${v.outcome}:${v.detail}`, ...(v.locateLimits ? { locateLimits: v.locateLimits } : {}) });
    // הבודק של האתר מצא את הנוסח השגוי: בשורה המעוגנת (ב-G — התיקון עוד לא מוזג), במקום אחר בקובץ, או בפסקה שאותרה
    if (v.outcome === ABSORPTION.PENDING) {
      const inPlace = ['original_in_place', 'original_relocated', 'edit_pending', 'edit_pending_relocated'].includes(v.detail);
      return no(spec.unfenced && inPlace ? 'fix_not_in_main_yet' : v.detail === 'original_elsewhere' ? 'original_still_in_file' : `wrong_text_located_${v.detail}`, { path, rule: evidence.rule });
    }
    const orig = noBom(found.originalLine);
    const fresh = noBom(found.newLine);
    const line = v.lineIndex === null ? null : file.texts[v.lineIndex];
    if (line === null || !(line === fresh || editState(line, lineEdit(orig, fresh)) === 'applied')) return no('fix_not_at_anchored_line', { path, rule: evidence.rule });
    if (originalPresent(file.texts, orig, fresh)) return no('original_still_in_file', { path, rule: evidence.rule });
    evidence.lineIndex = v.lineIndex;
  }

  if (spec.republish) {
    const built = await buildRepublish(r, ctx, checker, path, classifiedSha);
    if (built.error) return no(built.error, { path });
    // הצלבה: הבודק של האתר מעגן את השורה, הנוסח המקורי עומד בה, וזו השורה שה-resolver מצא (פסקה שנשברה מחדש — לאדם)
    const ruled = await ruleAt(checker, found, path, blobSha, ctx);
    if (ruled.error) return no(ruled.error, { path });
    const { v } = ruled;
    evidence.rule = `${v.outcome}:${v.detail}`;
    const inPlace = v.outcome === ABSORPTION.PENDING && ['original_in_place', 'original_relocated', 'edit_pending', 'edit_pending_relocated'].includes(v.detail);
    if (!inPlace) return no(`original_not_at_anchored_line_${v.detail}`, { path, rule: evidence.rule });
    if (v.lineIndex !== built.change.lineIndex) return no('locators_disagree', { path, rule: evidence.rule });
    evidence.lineIndex = built.change.lineIndex;
    return { ok: true, note, evidence, change: built.change, source: built.source, revision: built.revision };
  }
  return { ok: true, note, evidence };
}

/**
 * הכלל של האתר (הבודק של מעקב ה-PR, closed-pr.js) על הקובץ ב-main: העיגון לשכנים מהבסיס, מצב השורה, ושלב האיתור במגבלות
 * הבודק (ב-G — התקציב הגדול). הבדיקות כאן נשענות על העיגון שלו: "השורה המעוגנת" היא lineIndex של התוצאה כשהיא מעוגנת.
 */
async function ruleAt(checker, found, path, blobSha, ctx) {
  const file = await checker.file(path);
  ctx.loaded.add(checker, path);
  if (!file || file.blobSha !== blobSha) return { error: 'file_unavailable' };
  const v = await checker.evaluate({ ...found, path }, file);
  if (v.baseError) return { error: 'base_unavailable' };
  if (!v.anchored) return { error: 'not_anchored' };
  return { v, file };
}

/** הקומיט המצוטט (קידומת) בהיסטוריה של main, באחד הנתיבים (הנוכחי או הישן של ספר שהועבר); null כשלא נמצא. */
async function commitInMainTouching(ctx, cited, paths) {
  for (const path of paths) {
    if (!ctx.commits.has(path)) {
      ctx.commits.set(path, (async () => {
        const shas = [];
        for (let page = 1; page <= COMMIT_PAGES; page++) {
          const list = await ctx.checker.client.listCommits({ sha: ctx.head, path, perPage: COMMITS_PER_PAGE, page });
          shas.push(...list.map((x) => x.sha));
          if (list.length < COMMITS_PER_PAGE) break;
        }
        return shas;
      })());
    }
    const hit = (await ctx.commits.get(path)).find((s) => s.startsWith(cited));
    if (hit) return hit;
  }
  return null;
}

/**
 * פרסום מחדש כמו "אישור" של מתנדב (buildChangeFromSource ב-volunteer.js): המקור מאותר ב-main באותו resolver, והחבילה
 * החדשה נבנית מהשורה שנמצאה. "כבר תוקן", מקור שלא אותר או נתיב אחר — אינם עוברים (לאדם).
 */
async function buildRepublish(r, ctx, checker, path, classifiedSha) {
  const rev = (r.proposals || []).find((p) => p.revision === r.approval.revision);
  const newLine = computeNewLine(rev);
  if (!rev || newLine === null) return { error: 'no_proposal' };
  if (/[\r\n]/.test(newLine)) return { error: 'structural_change' };
  if (newLine.length > MAX_LINE) return { error: 'proposed_text_too_long' };
  if (ctx.config.publish.mode === 'disabled') return { error: 'publish_disabled' };
  const override = rev.targetPath ? { path: rev.targetPath, lineIndex: rev.targetLineIndex, expectedLine: rev.originalLine } : null;
  const pinned = { ...checker.git, getHead: () => checker.head() };
  const source = await resolveSource({ report: r, revision: rev, gitSource: pinned, source: ctx.config.source, override, contextLines: ctx.config.diffContextLines });
  if (source.status === 'already_applied') return { error: 'already_applied' };
  if (!USABLE_STATUSES.has(source.status)) return { error: `source_${source.status}` };
  if (source.path !== path) return { error: 'source_path_changed' };
  if (source.blobSha !== classifiedSha) return { error: 'file_changed_since_classification' };
  const target = proposedLineFor(source, newLine);
  const change = {
    changeId: newId('chg'), repo: ctx.config.source.repo, path: source.path, baseCommitSha: source.commitSha, baseBlobSha: source.blobSha,
    lineIndex: source.lineIndex, originalLine: source.currentLine, newLine: target,
  };
  change.changeDigest = computeChangeDigest({ path: change.path, base_blob_sha: change.baseBlobSha, line_index: change.lineIndex, original_line: change.originalLine, new_line: target });
  return { change, source, revision: rev.revision };
}

/** המעבר לכל סוג: $set, הרשומה ב-decisions, וסוג האירוע. */
function transitionFor(r, c, q, now) {
  const spec = SPECS[c.cls];
  const decisionId = newId('dec');
  const base = { decisionId, source: 'system', revision: r.currentRevision, generation: r.workflowGeneration, at: now };
  if (spec.republish) {
    const set = {
      'approval.changeId': q.change.changeId, 'publish.status': 'ready', 'publish.changeId': q.change.changeId, 'publish.lastError': null,
      'publish.conflictReason': null, 'dispatch.publish': true, 'manual.status': 'none', 'manual.handoffReason': null, 'manual.queuedAt': null,
      status: 'pending', assignedTo: null, resolvedSource: { ...q.source, generation: r.workflowGeneration + 1 },
    };
    const decision = { ...base, decision: 'republished', reasonCode: 'republish_original_approval', actorName: SCRIPT_NAME, changeId: q.change.changeId, message: 'פרסום מחדש של האישור המקורי' };
    return { set, decision, event: 'republish_requested', closed: null };
  }
  const k = spec.close;
  const set = {
    state: k.state, status: k.status, closedAt: now, resolvedAt: now, closeReason: k.closeReason,
    'manual.status': 'none', 'manual.handoffReason': null, 'manual.queuedAt': null, 'manual.claimedAt': null, 'manual.leaseExpiresAt': null,
    'manual.assigneeName': null, assignedTo: null, 'dispatch.publish': false,
    ...(k.published ? { 'publish.status': 'committed', 'publish.lastError': null, 'publish.conflictReason': null, 'inclusion.status': 'merged_to_main', 'inclusion.at': now } : {}),
  };
  const message = k.message ?? (q.note ? String(q.note).slice(0, 2000) : undefined);
  const decision = { ...base, decision: k.decision, reasonCode: k.closeReason, actorName: k.actorName, ...(message ? { message } : {}) };
  return { set, decision, event: k.event, closed: k.state };
}

/** כתיבה אחת, מותנית. 'written' | 'raced'. */
async function write(r, c, q, { now, runId }) {
  const t = transitionFor(r, c, q, now);
  const before = snapshotOf(r, t.set);
  if (q.change) {
    await ChangePackage.create({
      ...q.change, report: r._id, revision: q.revision, generation: r.workflowGeneration + 1, createdBy: 'volunteer', createdById: r.approval?.by ?? null,
    });
  }
  const updated = await ErrorReport.findOneAndUpdate(
    writeFence(r),
    { $set: t.set, $push: { decisions: t.decision }, $inc: { workflowGeneration: 1 } },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) {
    if (q.change) await ChangePackage.deleteOne({ changeId: q.change.changeId });
    return { result: 'raced' };
  }
  const ev = q.evidence;
  await logEvent(updated._id, t.event, SCRIPT_ACTOR, updated.workflowGeneration, {
    script: FAILED_PUBLISH_SCRIPT, run: runId, class: c.cls, bucket: c.bucket, fromGeneration: r.workflowGeneration,
    before: Object.fromEntries(before.map(([k, v]) => [k.replace(/\./g, '_'), v ?? null])), decisionId: t.decision.decisionId,
    prNumber: r.publish?.prNumber ?? null, path: ev.path, renamedFrom: ev.renamedFrom, blobSha: ev.blobSha, mainSha: ev.mainSha, lineIndex: ev.lineIndex ?? null,
    rule: ev.rule ?? null, ...(ev.locateLimits ? { locateLimits: ev.locateLimits } : {}),
    noteCategory: ev.noteCategory, noteSha256: ev.noteSha256, commits: ev.commits ?? null,
    ...(q.note ? { comment: String(q.note).slice(0, 200) } : {}),
    ...(c.cls === 'X' ? { reason: 'כבר תוקן במקור' } : {}),
    ...(q.change ? { changeId: q.change.changeId, previousChangeId: r.publish.changeId } : {}),
  });
  return {
    result: 'written',
    logRow: {
      id: String(r._id), class: c.cls, bucket: c.bucket, run: runId, fromGeneration: r.workflowGeneration, toGeneration: updated.workflowGeneration,
      closedState: t.closed, decisionId: t.decision.decisionId, changeId: q.change?.changeId ?? null, previousChangeId: q.change ? r.publish.changeId : null,
      before: before.map(([k, v]) => [k, encode(v)]), decisionsMissing: r.decisions === undefined,
    },
  };
}

/** שער המנוחה לפני כתיבה: סגור כשהוא אומר כך, וגם כשהוא נכשל (נכשל-סגור). */
async function gateClosed(isRestClosed) {
  try {
    return Boolean(await isRestClosed());
  } catch {
    return true;
  }
}

/**
 * הבדיקה מחדש (תמיד) והכתיבה (רק עם apply) לכל המועמדים, לפי סוג ואז נתיב.
 * @param {object} args
 * @param {object} args.config הגדרות התיקונים (loadCorrectionsConfig)
 * @param {Array<{id:string, bucket:string, cls:string}>} args.candidates מ-parseBuckets
 * @param {string} args.classifiedAt קומיט main שעליו סווגו המועמדים (40 תווים)
 * @param {Map<string,string>|null} [args.pathMap] ספרים שהועברו (נתיב ישן → חדש)
 * @param {string[]|null} [args.classes] רק הסוגים האלה (בלעדיו: DEFAULT_CLASSES — G רק במפורש)
 * @param {string[]} [args.exclude] מזהים שלא נוגעים בהם
 * @param {() => (boolean|Promise<boolean>)} [args.isRestClosed] נבדק לפני כל כתיבה
 * @param {(row:object) => void} [args.onWritten] שורה לכל כתיבה (--log); חריגה עוצרת את ההרצה
 * @param {{githubFetch?:Function, hooks?:{beforeWrite?:Function}}} [args.deps]
 */
export async function resolveFailedPublish({
  config, candidates, classifiedAt, apply = false, pathMap = null, classes = null, exclude = [], deps = {}, now = new Date(),
  isRestClosed = null, onWritten = null, runId = null,
}) {
  const excluded = new Set(exclude.map(String));
  const wanted = classes ?? DEFAULT_CLASSES;
  const chosen = candidates.filter((c) => wanted.includes(c.cls));
  const result = {
    apply, run: runId, mainSha: null, classifiedAt, publishMode: config.publish.mode, classesRun: [...wanted],
    classes: Object.fromEntries(CLASSES.filter((k) => chosen.some((c) => c.cls === k)).map((k) => [k, { candidates: 0, eligible: 0, written: 0, raced: 0, skipped: {} }])),
    eligibleIds: {}, needsPerson: [], rows: [], written: 0, raced: 0, errors: 0, errorSamples: [], stoppedForRest: false, logFailed: null,
  };
  if (!chosen.length) return result;
  const reports = await ErrorReport.find({ _id: { $in: chosen.map((c) => c.id) } }).lean();
  const byId = new Map(reports.map((r) => [String(r._id), r]));
  const changeIds = [...new Set(reports.map((r) => r.publish?.changeId).filter(Boolean))];
  const packages = new Map((await ChangePackage.find({ changeId: { $in: changeIds } }).lean()).map((p) => [p.changeId, p]));
  const checker = createAbsorptionChecker({ config, deps });
  const headInfo = await checker.head();
  result.mainSha = headInfo.commitSha;
  // G: אותו בודק בתקציב החישוב הגדול של סוג א (נוצר רק כשיש מועמדי G); כל בודק נעול על הראש של main שקרא
  let large = null;
  const checkerFor = (spec) => (spec.budget ? (large ??= createAbsorptionChecker({ config, deps: { ...deps, locateLimits: LOCATE_BUDGETS[spec.budget] } })) : checker);
  const loaded = [];
  const ctx = {
    checker, checkerFor, headInfo, head: headInfo.commitSha, classifiedAt, pathMap, packages, config, commits: new Map(),
    loaded: { add: (ck, path) => loaded.push([ck, path]) },
  };
  const pathKey = (c) => byId.get(c.id) && packages.get(byId.get(c.id).publish?.changeId)?.path || '';
  const ordered = [...chosen].sort((a, b) => CLASSES.indexOf(a.cls) - CLASSES.indexOf(b.cls) || pathKey(a).localeCompare(pathKey(b)) || a.id.localeCompare(b.id));

  for (const [i, c] of ordered.entries()) {
    const stats = result.classes[c.cls];
    stats.candidates += 1;
    const row = { id: c.id, class: c.cls, bucket: c.bucket, result: null, reason: null, path: null, renamedFrom: null, lineIndex: null, noteCategory: null, commits: null, rule: null };
    result.rows.push(row);
    const skip = (reason) => {
      row.result = 'skipped';
      row.reason = reason;
      count(stats.skipped, reason);
    };
    if (excluded.has(c.id)) {
      skip('excluded');
      continue;
    }
    const r = byId.get(c.id);
    let q;
    try {
      q = await qualify(r, c, ctx);
    } catch (err) {
      row.result = 'error';
      row.reason = err?.status ? `github_${err.status}` : 'error';
      result.errors += 1;
      if (result.errorSamples.length < SAMPLE_ERRORS) result.errorSamples.push({ id: c.id, error: String(err?.status ? `github_${err.status}` : err?.message || err).slice(0, 120) });
      continue;
    } finally {
      // קובץ שנבדק אינו נשמר עד סוף ההרצה (חלקם עשרות MB), אלא אם המועמד הבא מאותה חבילה-נתיב
      const next = ordered[i + 1];
      if (!next || pathKey(next) !== pathKey(c)) {
        for (const [ck, p] of loaded.splice(0)) await ck.forget(p);
      }
    }
    const ev = q.evidence || {};
    Object.assign(row, {
      path: ev.path ?? q.path ?? null, renamedFrom: ev.renamedFrom ?? null, lineIndex: ev.lineIndex ?? null, noteCategory: ev.noteCategory ?? q.noteCategory ?? null,
      commits: ev.commits ?? (q.commit ? [q.commit] : null), rule: ev.rule ?? q.rule ?? null,
    });
    if (!q.ok) {
      skip(q.reason);
      if (needsPerson(q.reason)) result.needsPerson.push({ id: c.id, class: c.cls, bucket: c.bucket, reason: q.reason });
      continue;
    }
    stats.eligible += 1;
    (result.eligibleIds[c.cls] ||= []).push(c.id);
    if (!apply) {
      row.result = 'eligible';
      continue;
    }
    if (isRestClosed && (await gateClosed(isRestClosed))) {
      result.stoppedForRest = true;
      row.result = 'stopped_rest_window';
      break;
    }
    let w;
    try {
      if (deps.hooks?.beforeWrite) await deps.hooks.beforeWrite(r, c);
      w = await write(r, c, q, { now, runId });
    } catch (err) {
      row.result = 'error';
      row.reason = 'write_failed';
      result.errors += 1;
      if (result.errorSamples.length < SAMPLE_ERRORS) result.errorSamples.push({ id: c.id, error: String(err?.message || err).slice(0, 120) });
      continue;
    }
    row.result = w.result;
    if (w.result === 'raced') {
      stats.raced += 1;
      result.raced += 1;
      continue;
    }
    stats.written += 1;
    result.written += 1;
    if (onWritten) {
      try {
        onWritten(w.logRow);
      } catch (err) {
        // בלי יומן מלא לא ממשיכים: מה שכבר נכתב מתועד גם ביומן הדיווח (data.script, data.before).
        result.logFailed = String(err?.message || err).slice(0, 200);
        break;
      }
    }
  }
  return result;
}

/**
 * ביטול לפי יומן ההרצה (--log): כל דיווח שלא השתנה מאז (ה-generation שאחרי הכתיבה, ובסגירה — המצב הסגור; בפרסום מחדש —
 * עדיין ממתין לפרסום עם אותה חבילה) חוזר לערכים הקודמים, והרשומה ב-decisions נמחקת. בפרסום מחדש גם החבילה החדשה נמחקת
 * ומשימת פרסום שטרם התחילה מבוטלת. דיווח שכבר התקדם (PR נפתח, מתנדב לקח) — לא נוגעים בו, ומדווחים.
 */
export async function revertFailedPublish({ rows, apply = false, now = new Date(), isRestClosed = null }) {
  const result = { apply, rows: rows.length, revertible: 0, reverted: 0, skippedChanged: 0, invalid: 0, changedIds: [], stoppedForRest: false };
  for (const row of rows) {
    if (!row || !/^[0-9a-f]{24}$/.test(String(row.id)) || !Number.isSafeInteger(row.toGeneration) || !Array.isArray(row.before) || !row.decisionId) {
      result.invalid += 1;
      continue;
    }
    const fence = row.changeId
      ? { _id: row.id, workflowGeneration: row.toGeneration, state: 'open', 'publish.status': 'ready', 'publish.changeId': row.changeId }
      : { _id: row.id, workflowGeneration: row.toGeneration, state: row.closedState };
    if (!(await ErrorReport.exists(fence))) {
      result.skippedChanged += 1;
      result.changedIds.push(String(row.id));
      continue;
    }
    result.revertible += 1;
    if (!apply) continue;
    if (isRestClosed && (await gateClosed(isRestClosed))) {
      result.stoppedForRest = true;
      break;
    }
    const set = {};
    const unset = {};
    for (const [k, v] of row.before) {
      if (isTagged(v, '$missing')) unset[k] = 1;
      else set[k] = decode(v);
    }
    // הרשומה שנוספה ל-decisions נמחקת (ואם לא היה מערך כלל — המערך כולו)
    if (row.decisionsMissing) unset.decisions = 1;
    const updated = await ErrorReport.findOneAndUpdate(
      fence,
      {
        ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}),
        ...(row.decisionsMissing ? {} : { $pull: { decisions: { decisionId: row.decisionId } } }), $inc: { workflowGeneration: 1 },
      },
      { returnDocument: 'after' },
    ).lean();
    if (!updated) {
      result.skippedChanged += 1;
      result.changedIds.push(String(row.id));
      continue;
    }
    if (row.changeId) {
      await CorrectionJob.updateMany(
        { report: updated._id, type: 'publish', changeId: row.changeId, status: 'pending' },
        { $set: { status: 'cancelled', outcome: 'reverted', finishedAt: now }, $unset: { activeKey: 1 }, $inc: { fence: 1 } },
      );
      await ChangePackage.deleteOne({ changeId: row.changeId, report: updated._id });
    }
    result.reverted += 1;
    await logEvent(updated._id, 'migration_reverted', SCRIPT_ACTOR, updated.workflowGeneration, { script: FAILED_PUBLISH_SCRIPT, run: row.run ?? null, class: row.class ?? null, revertedGeneration: row.toGeneration });
  }
  return result;
}

export function readLogRows(file) {
  const text = readFileSync(file, 'utf8');
  return text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
}

export const USAGE = [
  'שימוש: node scripts/resolve-corrections-failed-publish.mjs --candidates <buckets.json> --classified-at <sha> [--path-map <file.json>]',
  '         [--class B|C|D|X|F]... [--exclude <id>]... [--apply --log <file.jsonl>]',
  '       node scripts/resolve-corrections-failed-publish.mjs --revert <file.jsonl> [--apply]',
  '  בלי --apply: dry-run — כל מועמד נבדק מחדש מול main, בלי כתיבה.',
  '  --candidates F     results/buckets.json של החקירה (מועמדים בלבד; כל אחד נבדק מחדש)',
  '  --classified-at S  הקומיט של main שעליו נעשה הסיווג (ה-SHA של כל קובץ חייב להיות זהה גם עכשיו)',
  '  --path-map F       ספרים שהועברו: {"<נתיב ישן>": "<נתיב חדש>"}; רק כשהישן חסר ב-main והחדש קיים',
  '  --class K          רק הסוג K (אפשר כמה פעמים): B דחייה, C נקלט חלקית, D נקלט לפי מנהל הספרייה, X כבר תוקן, F פרסום מחדש,',
  '                     G קבצים ענקיים אחרי מיזוג ה-PR שלהם (רק במפורש; בלי --class: B, C, D, X, F)',
  '  --exclude ID       דיווח שלא נוגעים בו (אפשר כמה פעמים)',
  '  --log F            חובה עם --apply: שורת JSON לכל כתיבה, עם המצב הקודם (נוספת לסוף הקובץ) — הקלט של --revert',
  '  --revert F         ביטול לפי היומן: dry-run, ועם --apply — כתיבה',
  'קודי יציאה: 0 הצלחה; 1 שגיאות (הרצה חוזרת משלימה); 2 ארגומנטים שגויים; 3 סירוב או עצירה — שבת/יו"ט (גם ב-dry-run).',
].join('\n');

/** @returns {object | {error:string}} */
export function parseFailedPublishArgs(argv) {
  const opts = { apply: false, candidates: null, classifiedAt: null, pathMapFile: null, classes: [], exclude: [], logPath: null, revert: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const raw = String(argv[i]);
    const eq = raw.startsWith('--') ? raw.indexOf('=') : -1;
    const name = eq === -1 ? raw : raw.slice(0, eq);
    const inline = eq === -1 ? undefined : raw.slice(eq + 1);
    const value = () => (inline !== undefined ? inline : argv[++i]);
    const file = (flag) => {
      const v = value();
      return !v || v.startsWith('-') ? { error: `${flag} דורש נתיב קובץ` } : v;
    };
    switch (name) {
      case '--apply':
      case '--help':
      case '-h':
        if (inline !== undefined) return { error: `${name} אינו מקבל ערך` };
        if (name === '--apply') opts.apply = true;
        else opts.help = true;
        break;
      case '--candidates':
      case '--path-map':
      case '--log':
      case '--revert': {
        const v = file(name);
        if (v.error) return v;
        opts[{ '--candidates': 'candidates', '--path-map': 'pathMapFile', '--log': 'logPath', '--revert': 'revert' }[name]] = v;
        break;
      }
      case '--classified-at': {
        const v = value();
        if (!/^[0-9a-f]{40}$/.test(v ?? '')) return { error: '--classified-at דורש SHA מלא של קומיט (40 תווים)' };
        opts.classifiedAt = v;
        break;
      }
      case '--class': {
        const v = value();
        if (!CLASSES.includes(v)) return { error: `--class: אחד מ-${CLASSES.join(', ')}` };
        if (!opts.classes.includes(v)) opts.classes.push(v);
        break;
      }
      case '--exclude': {
        const v = value();
        if (!/^[0-9a-f]{24}$/.test(v ?? '')) return { error: '--exclude דורש מזהה דיווח (24 תווים הקסדצימליים)' };
        if (!opts.exclude.includes(v)) opts.exclude.push(v);
        break;
      }
      default:
        return { error: `ארגומנט לא מוכר: ${raw}` };
    }
  }
  if (opts.help) return opts;
  if (opts.revert) {
    if (opts.candidates || opts.classifiedAt || opts.pathMapFile || opts.classes.length || opts.exclude.length || opts.logPath) return { error: '--revert מקבל רק את קובץ היומן ו---apply' };
    return opts;
  }
  if (!opts.candidates) return { error: '--candidates (results/buckets.json) חובה' };
  if (!opts.classifiedAt) return { error: '--classified-at (הקומיט של main שעליו נעשה הסיווג) חובה' };
  if (opts.apply && !opts.logPath) return { error: '--apply דורש --log (בלי היומן אין --revert)' };
  if (!opts.apply && opts.logPath) return { error: '--log רק עם --apply' };
  return opts;
}

export const failedPublishRunId = (now = new Date()) => `failed-publish-${now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`;

/**
 * הסקריפט עצמו (הקובץ ב-scripts רק מחבר את המסד): ארגומנטים → שער שבת → קלט → הגדרות → בדיקה/כתיבה או ביטול → סיכום.
 * @param {string[]} argv
 * @param {object} [deps] connect/disconnect, ולבדיקות: env, loadConfig, isRestClosed, githubFetch, now, out, err, hooks
 * @returns {Promise<number>} קוד היציאה (EXIT)
 */
export async function runFailedPublishCli(argv, deps = {}) {
  const out = deps.out || ((s) => console.log(s));
  const errOut = deps.err || ((s) => console.error(s));
  const opts = parseFailedPublishArgs(argv);
  if (opts.error) {
    errOut(opts.error);
    errOut(USAGE);
    return EXIT.USAGE;
  }
  if (opts.help) {
    out(USAGE);
    return EXIT.OK;
  }
  const isRestClosed = async () => {
    try {
      return Boolean(await (deps.isRestClosed || (() => restClosed()))());
    } catch {
      return true;
    }
  };
  // לפני כל גישה למסד, גם ב-dry-run ובביטול: בשבת/יו"ט האתר סגור וה-worker מושהה.
  if (await isRestClosed()) {
    errOut('שבת/יום טוב (חלון המנוחה של האתר: מהשקיעה בערב שבת/חג עד צאת הכוכבים במוצאי שבת/חג בירושלים, או לפי Hebcal) — הסקריפט אינו רץ. יש להריץ אחרי סוף החלון.');
    return EXIT.REFUSED;
  }
  let candidates = null;
  let pathMap = null;
  let logRows = null;
  try {
    if (opts.revert) logRows = readLogRows(opts.revert);
    else {
      candidates = loadBuckets(opts.candidates);
      if (opts.pathMapFile) pathMap = loadPathMap(opts.pathMapFile);
    }
  } catch (err) {
    errOut(err.message);
    return EXIT.USAGE;
  }
  const now = deps.now ? deps.now() : new Date();
  if (deps.connect) await deps.connect();
  let fd = null;
  let logLines = 0;
  try {
    if (logRows) {
      const res = await revertFailedPublish({ rows: logRows, apply: opts.apply, now, isRestClosed: opts.apply ? isRestClosed : null });
      out(JSON.stringify(res, null, 2));
      if (!opts.apply) out('dry-run בלבד. להחלה: --apply');
      if (res.skippedChanged) errOut(`${res.skippedChanged} דיווחים השתנו מאז הכתיבה (למשל PR חדש נפתח או שמתנדב טיפל) — לא נגעו בהם; יש לבדוק אותם ידנית.`);
      if (res.stoppedForRest) {
        errOut('הביטול נעצר: התחיל חלון שבת/יום טוב. הרצה חוזרת אחרי סוף החלון ממשיכה.');
        return EXIT.REFUSED;
      }
      return res.invalid ? EXIT.ERRORS : EXIT.OK;
    }
    const config = await (deps.loadConfig || loadCorrectionsConfig)(deps.env || process.env);
    if (!config.source.token) errOut('אזהרה: אין טוקן GitHub — הקריאות מוגבלות ל-60 בשעה.');
    if (config.publish.mode === 'disabled' && (!opts.classes.length || opts.classes.includes('F'))) errOut('אזהרה: מצב הפרסום כבוי — סוג F (פרסום מחדש) לא ייכתב (publish_disabled).');
    if (!opts.classes.length) errOut('סוג G (הקבצים הענקיים) רץ רק עם --class G, אחרי מיזוג ה-PR שלהם.');
    if (opts.apply) {
      try {
        fd = openSync(opts.logPath, 'a');
      } catch (err) {
        errOut(`לא ניתן לפתוח את קובץ היומן ${opts.logPath}: ${err?.code || err?.message}`);
        return EXIT.USAGE;
      }
    }
    const runId = opts.apply ? failedPublishRunId(now) : null;
    const res = await resolveFailedPublish({
      config, candidates, classifiedAt: opts.classifiedAt, apply: opts.apply, pathMap, classes: opts.classes.length ? opts.classes : null,
      exclude: opts.exclude, deps: { githubFetch: deps.githubFetch || fetch, hooks: deps.hooks }, now, runId,
      isRestClosed: opts.apply ? isRestClosed : null,
      onWritten: fd === null ? null : (row) => {
        writeSync(fd, `${JSON.stringify({ ...row, at: new Date().toISOString() })}\n`);
        logLines += 1;
      },
    });
    out(JSON.stringify(res, null, 2));
    if (!opts.apply) {
      out('dry-run בלבד. להחלה: --apply --log <file.jsonl>');
      return res.errors ? EXIT.ERRORS : EXIT.OK;
    }
    out(`נכתבו ${res.written} דיווחים (הרצה ${runId}); יומן: ${opts.logPath} (${logLines} שורות). ביטול: --revert ${opts.logPath}`);
    if (res.raced) out(`${res.raced} דיווחים השתנו בין הבדיקה לכתיבה — לא נגעו בהם.`);
    if (res.logFailed) errOut(`הכתיבה ליומן נכשלה (${res.logFailed}) וההרצה נעצרה; מה שנכתב מתועד ביומן הדיווח (data.script, data.before).`);
    if (res.errors) errOut(`${res.errors} דיווחים לא טופלו בגלל שגיאות — הרצה חוזרת משלימה אותם.`);
    if (res.stoppedForRest) {
      errOut('ההרצה נעצרה: התחיל חלון שבת/יום טוב. הרצה חוזרת אחרי סוף החלון ממשיכה (מה שנכתב כבר אינו מועמד).');
      return EXIT.REFUSED;
    }
    return res.errors || res.logFailed ? EXIT.ERRORS : EXIT.OK;
  } finally {
    if (fd !== null) closeSync(fd);
    if (deps.disconnect) await deps.disconnect();
  }
}
