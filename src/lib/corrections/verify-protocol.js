/**
 * חוזה B מול שירות הבדיקה: בניית בקשה (§3.1), אימות תשובה (§3.4) וניתוב (§3.5).
 * תשובת השירות היא נתונים בלבד — שום כתובת/יעד ממנה אינו משמש לפעולה.
 */
import { computeChangeDigest } from './ocj1.js';
import { AUTHORITY } from './config.js';
import { computeNewLine } from './payload.js';
import { lineEdit } from './absorption.js';
import { buildLineHunk, proposedLineFor } from './unified-diff.js';

export const API_VERSION = '1';
export const DECISIONS = Object.freeze(['approved', 'rejected', 'needs_review', 'conflict', 'already_fixed']);
export const KNOWN_REASON_CODES = new Set([
  'ok', 'source_not_found', 'source_ambiguous', 'selection_not_found', 'selection_ambiguous', 'source_changed',
  'proposal_identical', 'proposal_invalid', 'content_doubtful', 'content_wrong', 'structural_change', 'out_of_scope',
  'service_capacity', 'unsupported_capability', 'manual_required',
]);

const SHA40 = /^[0-9a-f]{40}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// אותו מקור ואותה שורה שמהם נגזר ה-change_digest; מקור לא ודאי או בלי הקשר → null.
function requestDiff(source, revision) {
  if (!source || (source.status !== 'exact' && source.status !== 'relocated')) return null;
  return buildLineHunk({
    path: source.path, lineIndex: source.lineIndex, originalLine: source.currentLine,
    newLine: proposedLineFor(source, computeNewLine(revision)), context: source.context ?? null,
  });
}

/**
 * ההצעה כפי שהיא נשלחת. שורה שנערכה מאז הדיווח (rebasedNewLine): הבודק מקבל את השורה הנוכחית ואת השורה שתיכתב, ולא את השורה
 * הישנה — כך הוא בודק בדיוק את מה שיפורסם, ואינו צריך למזג בעצמו (בשורה ארוכה המיזוג שלו עבר את מגבלת החישוב, והדיווח חזר
 * כ"השירות דיווח על התנגשות"). הבחירה של המדווח נשמרת כשהיא עומדת בשורה הנוכחית כמו שהיא; אחרת — המילים שמשתנות.
 */
export function sentProposal(revision, source) {
  const asReported = {
    original_line: revision.originalLine,
    original_selection: revision.originalSelection ?? null,
    selection_offset: revision.selectionOffset ?? null,
    proposed_text: revision.proposedText ?? null,
    context_before: revision.contextBefore ?? '',
    context_after: revision.contextAfter ?? '',
  };
  const cur = source?.currentLine;
  const next = source?.rebasedNewLine;
  if (typeof cur !== 'string' || typeof next !== 'string' || cur === next) return asReported;
  const build = (start, end) => {
    const tail = cur.length - end;
    if (start < 0 || end < start || tail < 0 || next.length - tail < start) return null;
    const p = {
      original_line: cur, original_selection: cur.slice(start, end), selection_offset: { unit: 'utf16_code_units', start, end },
      proposed_text: next.slice(start, next.length - tail), context_before: cur.slice(0, start), context_after: cur.slice(end),
    };
    return p.context_before + p.proposed_text + p.context_after === next ? p : null;
  };
  const off = revision.selectionOffset;
  if (off && typeof revision.originalSelection === 'string') {
    const was = lineEdit(revision.originalLine, computeNewLine(revision) ?? '');
    const is = lineEdit(cur, next);
    const start = off.start + is.start - was.start;
    const kept = build(start, start + revision.originalSelection.length);
    if (kept && kept.original_selection === revision.originalSelection && kept.proposed_text === revision.proposedText) return kept;
  }
  return { original_line: cur, original_selection: null, selection_offset: null, proposed_text: next, context_before: '', context_after: '' };
}

/** בונה את גוף הבקשה מתוך הדיווח, ההצעה הנוכחית והמקור שאותר. */
export function buildVerifyRequest({ report, revision, requestId, requestedScope, source, change = null, reporterTrusted = false }) {
  return {
    api_version: API_VERSION,
    request_id: requestId,
    report_id: String(report._id),
    client_report_id: report.reportId,
    proposal_revision: revision.revision,
    workflow_generation: report.workflowGeneration,
    requested_review_scope: requestedScope,
    report: {
      kind: report.reportKind || 'free_text',
      book_title: report.bookTitle || '',
      current_ref: report.currentRef || '',
      he_ref: report.location?.heRef ?? null,
      source_folder: report.sourceFolder || '',
      library_build_id: report.location?.libraryBuildId ?? null,
      user_explanation: report.errorDetails || '',
      display_text: report.selectedText || '',
      // רק כשהמדווח אמין (reporter-trust.js): דגל בלבד, בלי זהות
      ...(reporterTrusted === true ? { reporter_trusted: true } : {}),
    },
    proposal: sentProposal(revision, source),
    source: source
      ? {
          repo: source.repo, ref: source.ref, commit_sha: source.commitSha, path: source.path,
          blob_sha: source.blobSha, line_index: source.lineIndex, current_line: source.currentLine, match: source.match,
        }
      : null,
    change: change ? { change_id: change.changeId, change_digest: change.changeDigest } : null,
    diff: requestDiff(source, revision),
  };
}

export const MAX_EVIDENCE = 24;
const EVIDENCE_SUPPORTS = new Set(['fix', 'original', 'neither']);
export const EVIDENCE_ROLES = Object.freeze(['same_work_witness', 'quotation', 'weak_lexical']);
export const COPY_OF_PREFIX = 'copy_of:';
export const MAX_COPY_GROUP = 40;
const clipText = (v, n) => (typeof v === 'string' ? v.slice(0, n) : typeof v === 'number' && Number.isFinite(v) ? String(v).slice(0, n) : null);

/**
 * ראיות השירות (evidence[], חוזה B §3.2) להצגה למתנדבים בלבד: עד 24 פריטים, שדות טקסט חתוכים, supports רק מהערכים
 * המוכרים וציון מספרי. נתונים בלבד — לעולם אינם משפיעים על ההחלטה או הניתוב. תשובה בלי evidence → מערך ריק.
 */
export function sanitizeEvidence(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const e of list) {
    if (!isObj(e)) continue;
    const item = {
      kind: clipText(e.kind, 40), source: clipText(e.source, 300), edition: clipText(e.edition, 300), ref: clipText(e.ref, 300),
      page: clipText(e.page, 40), snippet: clipText(e.snippet, 400), supports: EVIDENCE_SUPPORTS.has(e.supports) ? e.supports : null,
      score: typeof e.score === 'number' && Number.isFinite(e.score) ? e.score : null, assetId: clipText(e.assetId, 128),
    };
    // התפקיד נוסף רק כשהוא מוכר: ראיה בלי role נשמרת בדיוק כמו קודם
    const role = sanitizeEvidenceRole(e.role);
    if (role) item.role = role;
    if (!item.kind && !item.snippet) continue;
    out.push(item);
    if (out.length >= MAX_EVIDENCE) break;
  }
  return out;
}

/**
 * תפקיד הראיה (evidence[].role) להצגה בלבד: אחד הערכים המוכרים, או `copy_of:<קבוצה>` עם קבוצה לא ריקה עד 40 תווים
 * (בלי תווי בקרה). כל דבר אחר → null. אינו משפיע על ההחלטה או הניתוב.
 */
export function sanitizeEvidenceRole(v) {
  if (typeof v !== 'string') return null;
  if (EVIDENCE_ROLES.includes(v)) return v;
  if (!v.startsWith(COPY_OF_PREFIX)) return null;
  const group = cleanLine(v.slice(COPY_OF_PREFIX.length), MAX_COPY_GROUP);
  return group ? `${COPY_OF_PREFIX}${group}` : null;
}

const TRIAL_RULE_RE = /^[a-z][a-z0-9_]{0,63}$/;
/**
 * הכלל שבניסיון שהכריע את האישור (`trial_rule`): מזהה פשוט באותיות לטיניות קטנות, ספרות וקו תחתון, עד 64 תווים.
 * רק בהחלטת approved; אחרת, או ערך פגום → null. כשקיים — הפרסום של אותו דיווח רק ב-PR (worker.js), בלי קשר למצב הכללי.
 */
export function sanitizeTrialRule(v, decision) {
  if (decision !== 'approved' || typeof v !== 'string') return null;
  const t = v.trim();
  return TRIAL_RULE_RE.test(t) ? t : null;
}

// סימנים שמדווח מוסיף לעתים להצעה ("ומיהו?"), והשירות רשאי להשמיט כשהוא מאשר רק את תיקון המילה
export const DROPPABLE_MARKS = Object.freeze(['?', '!']);
// תקרת תאים לחישוב LCS על האמצע שאחרי קיצוץ התחילית והסיפא המשותפות; מעבר לה — לא מתקבל (נכשל סגור)
const MARK_DROP_MAX_CELLS = 16_000_000;

// אורך תת-הסדרה המשותפת הארוכה ביותר; null כשהאמצע גדול מהתקרה
function lcsLength(a, b) {
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const x = a.slice(pre, a.length - suf);
  const y = b.slice(pre, b.length - suf);
  if (x.length * y.length > MARK_DROP_MAX_CELLS) return null;
  let row = new Array(y.length + 1).fill(0);
  for (let i = 1; i <= x.length; i++) {
    const next = new Array(y.length + 1).fill(0);
    for (let j = 1; j <= y.length; j++) next[j] = x[i - 1] === y[j - 1] ? row[j - 1] + 1 : Math.max(row[j], next[j - 1]);
    row = next;
  }
  return pre + suf + row[y.length];
}

/**
 * האם שורת השירות היא ההצעה, בלי סימן אחד או יותר מ-`?`/`!` שהמדווח הוסיף — וזה ההבדל היחיד.
 * - serviceLine מתקבלת מ-proposedLine במחיקת תווים בלבד, וכל תו שנמחק הוא `?` או `!` (שאר התווים — זהים בבתים, כולל רווחים);
 * - שום סימן שהיה בשורה המקורית אינו נמחק: LCS(מקורית, שירות) == LCS(מקורית, הצעה), כלומר כל מה שההצעה שמרה מהמקורית
 *   נשמר גם בשורת השירות — סימן מקורי שנמחק מקטין אותו;
 * - שורת השירות שונה מההצעה וגם מהמקורית (נשאר תיקון ממשי).
 * קלט לא מחרוזתי, או שורה ארוכה מדי לחישוב — false.
 */
export function isAddedMarkDrop({ originalLine, proposedLine, serviceLine }) {
  if (typeof originalLine !== 'string' || typeof proposedLine !== 'string' || typeof serviceLine !== 'string') return false;
  if (serviceLine === proposedLine || serviceLine === originalLine || serviceLine.length >= proposedLine.length) return false;
  let j = 0;
  for (let i = 0; i < proposedLine.length; i++) {
    if (j < serviceLine.length && proposedLine[i] === serviceLine[j]) j++;
    else if (!DROPPABLE_MARKS.includes(proposedLine[i])) return false;
  }
  if (j !== serviceLine.length) return false;
  const kept = lcsLength(originalLine, proposedLine);
  const keptAfter = lcsLength(originalLine, serviceLine);
  return kept !== null && keptAfter !== null && kept === keptAfter;
}

/** הסיומת של trial_rule באישור שבו השירות תיקן את הרווח שבקצה הבחירה של המדווח. */
export const EDGE_SPACE_SUFFIX = '_edge_space';
const SPACING_EDGE_RULE = `approve_spacing${EDGE_SPACE_SUFFIX}`;
export const isEdgeSpaceRule = (trialRule) => typeof trialRule === 'string' && trialRule.endsWith(EDGE_SPACE_SUFFIX);

/**
 * האם שורת השירות היא ההצעה, עם רווח אחד שנוסף או הוסר בקצה הקטע שהשתנה — וזה ההבדל היחיד. המדווח סימן "חשבון " עם הרווח
 * וכתב "העליון" בלעדיו (המילה הבאה הייתה נדבקת), או להפך.
 * - לכל היותר רווח אחד בכל אחד משני קצות הקטע ששונה, ושאר התווים זהים בבתים;
 * - שורת השירות שונה מההצעה וגם מהמקורית (נשאר תיקון ממשי);
 * - spacesOnly: התיקון עצמו הוא ברווחים בלבד ("אומר ין " → "אומרין"), ולכן האותיות זהות למקור. רק בכלל הרווחים של השירות.
 */
export function isEdgeSpaceRepair({ originalLine, proposedLine, serviceLine, spacesOnly = false }) {
  if (typeof originalLine !== 'string' || typeof proposedLine !== 'string' || typeof serviceLine !== 'string') return false;
  if (serviceLine === proposedLine || serviceLine === originalLine) return false;
  const squeeze = (s) => s.replace(/ /g, '');
  if (squeeze(serviceLine) !== squeeze(proposedLine) || (squeeze(serviceLine) === squeeze(originalLine)) !== spacesOnly) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < proposedLine.length || j < serviceLine.length) {
    if (proposedLine[i] === serviceLine[j]) { i++; j++; }
    else if (serviceLine[j] === ' ') { j++; edits++; }
    else if (proposedLine[i] === ' ') { i++; edits++; }
    else return false;
    if (edits > 2) return false;
  }
  return true;
}

export const MAX_EXPLANATION_TEXT = 600;
export const MAX_EXPLANATION_MODEL = 80;
export const MAX_EXPLANATION_NOTE = 200;
// תווי בקרה (C0/C1), רווחים לא רגילים ותווי כיוון נסתרים — מוחלפים ברווח וגם מכווצים; אין טקסט שמגיע לתצוגה ככלי כיוון
const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u2028-\u202E\u2060-\u2069\uFEFF]+/g;
const cleanLine = (v, n) => (typeof v === 'string' ? v.replace(CONTROL_CHARS, ' ').replace(/ {2,}/g, ' ').trim().slice(0, n) : '');

/**
 * ההסבר האוטומטי למתנדב (`volunteer_explanation`, חוזה B §3.2) להצגה בלבד: רק `source === "llm"` וטקסט לא ריק; בלי תווי בקרה;
 * text עד 600, model עד 80, note עד 200. כל דבר אחר → null (התעלמות, לעולם לא שגיאה). אינו משפיע על ההחלטה או הניתוב.
 * @returns {{text:string, model:string|null, note:string|null}|null}
 */
export function sanitizeVolunteerExplanation(x) {
  if (!isObj(x) || x.source !== 'llm') return null;
  const text = cleanLine(x.text, MAX_EXPLANATION_TEXT);
  if (!text) return null;
  return { text, model: cleanLine(x.model, MAX_EXPLANATION_MODEL) || null, note: cleanLine(x.note, MAX_EXPLANATION_NOTE) || null };
}

function bad(reason) {
  return { ok: false, reason };
}

/**
 * מאמת תשובת 200/202 מול הבקשה והמצב הנוכחי (§3.4). לא משנה מצב.
 * @returns {{ok:true, kind:'pending', jobId, pollAfterSeconds} | {ok:true, kind:'decision', stale:boolean, value, authorityExceeded:boolean} | {ok:false, reason}}
 */
export function validateVerifyResponse(body, { request, currentGeneration, siteAuthority }) {
  if (!isObj(body)) return bad('invalid_json');
  if (body.api_version !== API_VERSION) return bad('unsupported_api_version');
  if (body.request_id !== request.request_id) return bad('response_mismatch');

  if (body.processing_status === 'pending') {
    if (typeof body.job_id !== 'string' || !ID_RE.test(body.job_id)) return bad('missing_fields');
    const poll = Number.isSafeInteger(body.poll_after_seconds) && body.poll_after_seconds > 0 ? body.poll_after_seconds : 30;
    return { ok: true, kind: 'pending', jobId: body.job_id, pollAfterSeconds: poll };
  }
  if (body.processing_status === 'failed') {
    return { ok: false, reason: 'service_failed', reasonCode: typeof body.reason_code === 'string' ? body.reason_code : null };
  }
  if (body.processing_status !== 'completed') return bad('missing_fields');

  if (body.report_id !== request.report_id || body.proposal_revision !== request.proposal_revision) return bad('response_mismatch');
  if (!Number.isSafeInteger(body.workflow_generation)) return bad('missing_fields');
  if (typeof body.decision_id !== 'string' || !ID_RE.test(body.decision_id)) return bad('missing_fields');
  if (!DECISIONS.includes(body.decision)) return bad('unknown_decision');
  if (typeof body.reason_code !== 'string' || body.reason_code.length > 100) return bad('missing_fields');
  if (body.reason_code === 'unsupported_capability') return bad('unsupported_capability');

  const needsChange = body.decision === 'approved' || body.decision === 'already_fixed';
  let change = null;
  if (needsChange) {
    const c = body.change;
    if (!isObj(c) || !isObj(c.target) || !isObj(c.base)) return bad('invalid_response');
    if (typeof c.change_id !== 'string' || !ID_RE.test(c.change_id)) return bad('invalid_response');
    if (typeof c.change_digest !== 'string' || !SHA256.test(c.change_digest)) return bad('invalid_response');
    if (typeof c.target.path !== 'string' || !Number.isSafeInteger(c.target.line_index) || c.target.line_index < 0) return bad('invalid_response');
    if (!SHA40.test(String(c.base.blob_sha)) || !SHA40.test(String(c.base.commit_sha))) return bad('invalid_response');
    if (typeof c.original_line !== 'string' || typeof c.new_line !== 'string') return bad('invalid_response');
    let local;
    try {
      local = computeChangeDigest({
        path: c.target.path, base_blob_sha: c.base.blob_sha, line_index: c.target.line_index,
        original_line: c.original_line, new_line: c.new_line,
      });
    } catch {
      // OCJ-1 דוחה קלט פסול (למשל surrogate בודד, שמגיע כ-escape חוקי ב-JSON): תשובה פגומה, לא חריגה.
      return bad('invalid_response');
    }
    if (local !== c.change_digest) return bad('invalid_response');
    change = {
      changeId: c.change_id, changeDigest: c.change_digest, repo: typeof c.target.repo === 'string' ? c.target.repo : null,
      path: c.target.path, lineIndex: c.target.line_index, baseCommitSha: c.base.commit_sha, baseBlobSha: c.base.blob_sha,
      originalLine: c.original_line, newLine: c.new_line,
    };
  }

  let scope = null;
  let authorityExceeded = false;
  if (body.decision === 'approved') {
    if (body.approval_scope !== AUTHORITY.TECHNICAL_ONLY && body.approval_scope !== AUTHORITY.FULL) return bad('invalid_response');
    scope = body.approval_scope;
    if (scope === AUTHORITY.FULL && siteAuthority !== AUTHORITY.FULL) {
      scope = AUTHORITY.TECHNICAL_ONLY;
      authorityExceeded = true;
    }
  }

  const candidates = Array.isArray(body.candidates)
    ? body.candidates.slice(0, 20).filter((c) => isObj(c) && typeof c.path === 'string' && Number.isSafeInteger(c.line_index) && typeof c.line === 'string')
      .map((c) => ({ path: c.path.slice(0, 1000), lineIndex: c.line_index, line: c.line.slice(0, 20_000) }))
    : [];

  return {
    ok: true,
    kind: 'decision',
    stale: body.workflow_generation !== currentGeneration,
    authorityExceeded,
    value: {
      decisionId: body.decision_id,
      decision: body.decision,
      approvalScope: scope,
      reasonCode: body.reason_code,
      reasonKnown: KNOWN_REASON_CODES.has(body.reason_code) || body.reason_code.startsWith('svc_'),
      message: typeof body.message === 'string' ? body.message.slice(0, 2000) : '',
      change,
      candidates,
      evidence: sanitizeEvidence(body.evidence),
      volunteerExplanation: sanitizeVolunteerExplanation(body.volunteer_explanation),
      trialRule: sanitizeTrialRule(body.trial_rule, body.decision),
      workflowGeneration: body.workflow_generation,
    },
  };
}

const TAG_SPLIT_RE = /(<[^<>]*>)/;
/**
 * השורה שתתפרסם שומרת על התגיות של הספרייה: אותן תגיות בדיוק (כולל תכונות), באותו סדר ובאותו מקום — רק טקסט שבין תגיות
 * משתנה. שני קטעי טקסט סמוכים ששניהם השתנו → false: כך נראית גם תגית שזזה ממקומה, ואין כאן ניחוש. ספק → false (מתנדב).
 */
export function keepsLibraryTags(currentLine, newLine) {
  if (typeof currentLine !== 'string' || typeof newLine !== 'string' || currentLine === newLine) return false;
  const a = currentLine.split(TAG_SPLIT_RE);
  const b = newLine.split(TAG_SPLIT_RE);
  if (a.length !== b.length) return false;
  let changedBefore = false; // קטע הטקסט הקודם (בלי לספור קטעים ריקים בין תגיות צמודות) השתנה
  for (let i = 0; i < a.length; i++) {
    const tag = i % 2 === 1;
    if (a[i] !== b[i]) {
      if (tag || changedBefore) return false;
      changedBefore = true;
    } else if (!tag && a[i].trim() !== '') changedBefore = false;
  }
  return true;
}

/**
 * ניתוב לאחר תשובה תקינה (§3.5). פונקציה טהורה; ההחלה בפועל מותנית-גרסה במקום אחר.
 * ctx: { requestedScope, siteAuthority, autoPublish, autoRejectAllowed, sentNewLine, sentOriginalLine, sentPath, sentLineIndex,
 *        manualActive, finalState, localAlreadyFixedVerified, inexactMatch, tagsKept }
 * inexactMatch: השורה אותרה בתגיות אחרות מאלה שבדיווח; האישור מתפרסם (תמיד כ-PR, packagePublishMode) רק כש-tagsKept.
 * markDropped: אישור שבו השירות השמיט סימן ?/! שהמדווח הוסיף (isAddedMarkDrop) — מתפרסמת שורת השירות.
 * spaceRepaired: אישור שבו השירות תיקן רק את הרווח שבקצה הבחירה (isEdgeSpaceRepair) — אותם תנאים, ומתפרסמת שורת השירות.
 * @returns {{route:'publish'|'manual'|'close_already_fixed'|'close_rejected', handoffReason?:string, serviceRevision?:boolean, markDropped?:boolean, spaceRepaired?:boolean}}
 */
export function routeVerifyDecision(value, ctx) {
  if (ctx.finalState) return { route: 'manual', handoffReason: 'final_state' };
  if (ctx.manualActive) return { route: 'manual', handoffReason: 'manual_active' };
  if (!value.reasonKnown) return { route: 'manual', handoffReason: 'unknown_reason_code' };

  switch (value.decision) {
    case 'approved': {
      const c = value.change;
      const otherTarget = c.path !== ctx.sentPath || c.lineIndex !== ctx.sentLineIndex
        || c.baseBlobSha !== ctx.sentBlobSha || (c.repo !== null && c.repo !== ctx.sentRepo);
      const lineDiffers = c.newLine !== ctx.sentNewLine;
      const modified = { route: 'manual', handoffReason: 'service_modified_proposal', serviceRevision: lineDiffers };
      if (otherTarget) return modified;
      // השירות השמיט רק סימן ?/! שהמדווח הוסיף: מתקבל רק בכלל בניסיון (ולכן תמיד PR — packagePublishMode), על אותה שורה
      // מקורית שנשלחה, ורק כשהאישור היה מתפרסם בלאו הכי; בכל מקרה אחר — כמו היום, הצעת השירות עוברת למתנדב.
      const onTrial = lineDiffers && typeof value.trialRule === 'string' && value.trialRule !== ''
        && typeof ctx.sentOriginalLine === 'string' && c.originalLine === ctx.sentOriginalLine;
      const lines = { originalLine: ctx.sentOriginalLine, proposedLine: ctx.sentNewLine, serviceLine: c.newLine };
      const spaceRepaired = onTrial && isEdgeSpaceRule(value.trialRule) && isEdgeSpaceRepair({ ...lines, spacesOnly: value.trialRule === SPACING_EDGE_RULE });
      const markDropped = onTrial && !spaceRepaired && isAddedMarkDrop(lines);
      const repaired = markDropped || spaceRepaired;
      if (lineDiffers && !repaired) return modified;
      if (value.approvalScope !== AUTHORITY.FULL) return repaired ? modified : { route: 'manual', handoffReason: 'needs_content_review' };
      // שורה שאותרה לפי התוכן בלבד (תגיות שונות מהשורה שדווחה): האישור חל רק כשהשורה שתתפרסם שומרת על תגיות הספרייה
      // (keepsLibraryTags) ועל אותה שורה שנשלחה; אחרת — מתנדב
      if (ctx.inexactMatch === true && !(ctx.tagsKept === true && c.originalLine === ctx.sentOriginalLine)) return repaired ? modified : { route: 'manual', handoffReason: 'inexact_match_review' };
      const allowed = ctx.siteAuthority === AUTHORITY.FULL && ctx.autoPublish === true && ctx.requestedScope === AUTHORITY.FULL;
      if (!allowed) return repaired ? modified : { route: 'manual', handoffReason: 'auto_publish_not_permitted' };
      if (spaceRepaired) return { route: 'publish', spaceRepaired: true };
      return markDropped ? { route: 'publish', markDropped: true } : { route: 'publish' };
    }
    case 'already_fixed':
      return ctx.localAlreadyFixedVerified ? { route: 'close_already_fixed' } : { route: 'manual', handoffReason: 'already_fixed_unverified' };
    case 'rejected':
      return ctx.autoRejectAllowed && ctx.inexactMatch !== true && ctx.siteAuthority !== AUTHORITY.NONE
        ? { route: 'close_rejected' }
        : { route: 'manual', handoffReason: 'manual_reject_review' };
    case 'conflict':
      return { route: 'manual', handoffReason: 'service_conflict' };
    case 'needs_review':
    default:
      return { route: 'manual', handoffReason: 'needs_review' };
  }
}
