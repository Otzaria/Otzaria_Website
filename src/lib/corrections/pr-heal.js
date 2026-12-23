/**
 * PR פתוח שהבסיס שלו השתנה (מנהל הספרייה מיזג PR אחר על אותה פסקה, או החיל תיקונים בקומיט מרוכז), ולכן אינו ניתן
 * למיזוג/ל-rebase: ה-worker בונה מחדש את הקומיט היחיד של ה-PR על הראש הנוכחי של main ומעדכן (force) את אותו ענף —
 * מספר ה-PR נשמר, וה-PR שוב נקי. העריכה המאושרת מוחלת מחדש רק לפי הכללים הקיימים, בלי שום כלל חדש:
 *  - השורה המקורית כלשונה במקום שאותר — האיתור של המפרסם (resolveRebased מול הבסיס של החבילה: במקום, או שזזה);
 *  - הפסקה נערכה מאז בתיקונים אחרים — REBASE_RULE (matchRebasedLines, כמו בדיווח חדש על שורה שנערכה): הטעות בהקשרה בשורה
 *    אחת בלבד, דמיון ≥0.9 ובפער ≥0.25 מכל שורה אחרת, עד 200 שורות מהמקום, ומיזוג נקי שתוצאתו בדיוק העריכה המאושרת.
 *  שני המאתרים שהכריעו חייבים להסכים. כל ספק — לא נכתב.
 * התיקון כבר ב-main → הדיווח נסגר כ"נקלט" (רק לפי כלל קיים: "כבר תוקן" של המפרסם יחד עם בדיקת הקובץ כולו, כלל הקליטה v10,
 * או ראיה מקומיט — commit-evidence.js). ה-PR עצמו אינו נסגר: זה של מנהל הספרייה.
 * אי אפשר להחיל בוודאות → ממתינים (healGraceSeconds: אולי מנהל הספרייה יסגור עם הערה, או ש-main ישתנה), ואז ידני עם
 * סיבה מפורשת (pr_conflict_unhealable).
 * בטיחות הכתיבה: force רק לענף corrections/* של ה-PR הזה, רק כשה-PR פתוח, והראש שלו הוא הקומיט שהאתר רשם או קומיט של
 * האתר עצמו לאותו ניסיון פרסום (Publish-Attempt); ה-PR נקרא שוב מיד לפני הכתיבה. דיווח בהמתנה מכוונת (publish.hold) — בלי.
 */
import ErrorReport from '../../models/ErrorReport.js';
import { splitSourceLines, applyLineChange } from './source-text.js';
import { matchLine, matchRebasedLines, matchEditedLines } from './resolver.js';
import { resolveRebased, buildCommitMessage, MAX_API_BLOB_BYTES } from './publisher.js';
import { fixHeldIn } from './commit-evidence.js';
import { ABSORPTION } from './absorption.js';
import { logEvent, manualQueueSet } from './store.js';

const BOM = '﻿';
const noBom = (s) => (String(s ?? '').startsWith(BOM) ? String(s).slice(1) : String(s ?? ''));
const linesOf = (content) => splitSourceLines(content).lines.map((l) => l.text);

/** סיבת ההעברה לידני כשאי אפשר לבנות את ה-PR מחדש בוודאות (תווית ב-states.js). */
export const UNHEALABLE = 'pr_conflict_unhealable';
/** סיבת הסגירה של דיווח שהתיקון שלו כבר ב-main כשה-PR עדיין פתוח. */
export const ABSORBED_WHILE_OPEN = 'absorbed_while_pr_open';
// רשת ביטחון: ה-PR נבנה מחדש לכל היותר כך פעמים (כל בנייה דורשת ש-main השתנה בקובץ באופן מתנגש).
export const MAX_REBUILDS = 20;

/**
 * הבסיס שעליו ה-PR בנוי עכשיו: אחרי בנייה מחדש — השורה שנכתבה אז (publish.rebuilt); אחרת — חבילת השינוי.
 * @returns {{blobSha:string, lineIndex:number, line:string, newLine:string}}
 */
export function effectiveBase(r, change) {
  const b = r.publish?.rebuilt;
  if (b && typeof b.line === 'string' && typeof b.newLine === 'string' && Number.isSafeInteger(b.lineIndex)) {
    return { blobSha: b.blobSha, lineIndex: b.lineIndex, line: b.line, newLine: b.newLine };
  }
  return { blobSha: change.baseBlobSha, lineIndex: change.lineIndex, line: change.originalLine, newLine: change.newLine };
}

/**
 * האם ה-PR פתוח "מתנגש": הקובץ ב-main השתנה מאז הבסיס של ה-PR, ושורת היעד אינה עוד במקומה כמו בבסיס (או כבר מתוקנת שם);
 * או ש-GitHub קובע שאינו ניתן למיזוג/ל-rebase (שינוי בשורה סמוכה) — רק כשראש ה-PR הוא הקומיט שהאתר רשם.
 * @param {{content:string, blobSha:string}|null} file הקובץ ב-main
 */
export function openPullConflict(r, pr, change, file) {
  if (!file) return { conflict: true, reason: 'target_missing' };
  const eff = effectiveBase(r, change);
  if (file.blobSha === eff.blobSha) return { conflict: false, reason: null };
  const m = matchLine(file.content, { originalLine: eff.line, lineIndex: eff.lineIndex, newLine: eff.newLine });
  const inPlace = (m.status === 'exact' || m.status === 'already_applied') && m.lineIndex === eff.lineIndex;
  const ownHead = !pr?.headSha || pr.headSha === r.publish?.commitSha;
  if (!inPlace) return { conflict: true, reason: 'line_changed' };
  if (ownHead && (pr?.mergeable === false || pr?.rebaseable === false)) return { conflict: true, reason: 'github_not_mergeable' };
  return { conflict: false, reason: null };
}

/**
 * איפה ומה לכתוב ב-main כדי להחיל שוב את העריכה המאושרת (טהור).
 * @param {string} content הקובץ בראש main
 * @param {string[]|null} baseLines הקובץ בבסיס של החבילה
 * @param {{lineIndex:number, originalLine:string, newLine:string}} change
 * @returns {{kind:'write', lineIndex:number, current:string, newLine:string, rule:string} | {kind:'fixed'} | {kind:'none', reason:string}}
 */
export function planRebuild(content, baseLines, change) {
  const orig = noBom(change.originalLine);
  const fresh = noBom(change.newLine);
  if (/[\r\n]/.test(fresh)) return { kind: 'none', reason: 'structural_change' };
  const lines = linesOf(content);
  const located = resolveRebased(content, baseLines, change);
  if (located.status === 'already_fixed') return fixHeldIn(lines, change).ok ? { kind: 'fixed', reason: 'already_fixed' } : { kind: 'none', reason: 'fixed_but_original_elsewhere' };
  let hint = null;
  if (located.status === 'target') {
    if (lines[located.line] === orig) {
      return { kind: 'write', lineIndex: located.line, current: orig, newLine: fresh, rule: located.line === change.lineIndex ? 'in_place' : 'relocated' };
    }
    hint = located.line;
  }
  const m = matchRebasedLines(lines, orig, fresh, change.lineIndex);
  if (m) {
    if (hint !== null && hint !== m.lineIndex) return { kind: 'none', reason: 'locators_disagree' };
    return { kind: 'write', lineIndex: m.lineIndex, current: m.currentLine, newLine: m.rebasedNewLine, rule: 'rebased' };
  }
  // גם מילה סמוכה לתיקון השתנתה ב-main (edited-line.js): כל שינוי שאושר נבדק במקומו — עדיין להחלה, או כבר שם
  const e = matchEditedLines(lines, orig, fresh, change.lineIndex);
  if (e && (hint === null || hint === e.lineIndex)) {
    if (e.status === 'already_applied') return { kind: 'fixed', reason: 'edit_applied' };
    return { kind: 'write', lineIndex: e.lineIndex, current: e.currentLine, newLine: e.rebasedNewLine, rule: 'edited' };
  }
  return { kind: 'none', reason: located.status === 'conflict' ? `unlocated_${located.details?.locate ?? located.reason}` : 'rebase_rule_failed' };
}

const isOwnCommit = async (client, sha, attemptId) => {
  if (!sha || !attemptId) return false;
  const c = await client.getCommit(sha);
  return String(c.message || '').includes(`Publish-Attempt: ${attemptId}`);
};

// תנאי הכתיבה בדיווח: אותו PR פתוח, באותה גרסה, עם הקומיט שנקרא.
const openFence = (r) => ({
  _id: r._id, state: 'open', workflowGeneration: r.workflowGeneration, 'publish.status': 'pr_opened', 'publish.prNumber': r.publish.prNumber,
  'publish.prClosedAt': null, 'publish.commitSha': r.publish.commitSha ?? null,
});

/** התיקון כבר ב-main כשה-PR פתוח: "כבר תוקן" של המפרסם (עם בדיקת הקובץ כולו), כלל הקליטה v10, או ראיה מקומיט. */
async function fixAlreadyInMain(r, plan, ctx) {
  if (plan.kind === 'fixed') return { by: 'already_fixed_rule', verdict: null };
  const checker = ctx.getChecker();
  const verdict = await checker.check(r);
  if (verdict.outcome === ABSORPTION.ABSORBED) return { by: `absorption_v10:${verdict.detail}`, verdict };
  const found = await checker.change(r);
  if (found.error || found.from !== 'package') return null;
  const ev = await checker.commitEvidence(found, null);
  return ev.verified ? { by: 'commit_evidence', evidence: ev, verdict: null } : null;
}

async function closeAbsorbedOpen(r, found, { now, actor, mainSha }) {
  const update = {
    $set: {
      state: 'closed_published', status: 'resolved', closedAt: now, resolvedAt: now, closeReason: ABSORBED_WHILE_OPEN, 'manual.status': 'none',
      'dispatch.publish': false, 'publish.status': 'committed', 'publish.absorbed': true, 'publish.lastError': null, 'publish.conflictReason': null,
      'publish.updatedAt': now, 'inclusion.status': 'merged_to_main', 'inclusion.at': now,
    },
    $inc: { workflowGeneration: 1 },
  };
  const updated = await ErrorReport.findOneAndUpdate(openFence(r), update, { returnDocument: 'after' }).lean();
  if (!updated) return 'raced';
  await logEvent(r._id, 'pr_absorbed_while_open', actor, updated.workflowGeneration, {
    prNumber: r.publish.prNumber, by: found.by, mainSha, commit: found.evidence?.commit ?? null, hits: found.evidence?.hits ?? null,
  });
  return 'absorbed';
}

async function markUnhealable(r, reason, { now, actor, graceSeconds }) {
  const since = r.publish?.unhealableSince ? new Date(r.publish.unhealableSince) : null;
  if (!since || now.getTime() - since.getTime() < graceSeconds * 1000) {
    const res = await ErrorReport.updateOne(openFence(r), {
      $set: { 'publish.unhealableSince': since ?? now, 'publish.conflictReason': UNHEALABLE, 'publish.lastError': `heal:${reason}`.slice(0, 120), 'publish.updatedAt': now },
    });
    if (res.matchedCount !== 1) return 'raced';
    if (!since) await logEvent(r._id, 'pr_heal_waiting', actor, r.workflowGeneration, { prNumber: r.publish.prNumber, reason });
    return 'waiting';
  }
  // כמו "המקור השתנה אחרי האישור" במפרסם: האישור נפסל, ההצעה נשמרת, מתנדב מכריע על השורה העדכנית
  const updated = await ErrorReport.findOneAndUpdate(openFence(r), {
    $set: {
      'publish.status': 'failed', 'publish.lastError': UNHEALABLE, 'publish.conflictReason': UNHEALABLE, 'publish.updatedAt': now,
      'approval.authority': 'none', 'approval.scope': 'none', 'approval.changeId': null, resolvedSource: null, ...manualQueueSet(UNHEALABLE, now),
    },
    $inc: { workflowGeneration: 1 },
  }, { returnDocument: 'after' }).lean();
  if (!updated) return 'raced';
  await logEvent(r._id, UNHEALABLE, actor, updated.workflowGeneration, { prNumber: r.publish.prNumber, reason, since });
  return 'handoff';
}

/**
 * בנייה מחדש של PR פתוח שמתנגש (או סגירה/המתנה/ידני — ראו בראש הקובץ). מניח ש-openPullConflict קבע התנגשות.
 * @param {object} a
 * @param {object} a.r הדיווח  @param {object} a.pr ה-PR (getPull)  @param {object} a.change חבילת השינוי
 * @param {{content:string, blobSha:string, lossy?:boolean}} a.file הקובץ בראש main
 * @param {{commitSha:string, treeSha:string}} a.head ראש main
 * @param {{client:object, git:object, getChecker:Function, config:object, now:Date, actor:object, dryRun?:boolean}} a.ctx
 *   client/git — ריפו הפרסום (כתיבה) ו-main שלו; getChecker — בודק הקליטה (closed-pr.js); dryRun — רק התוכנית, בלי כתיבה
 * @returns {Promise<{action:string, handled:boolean, reason?:string, plan?:object, commitSha?:string}>}
 *   handled — הדיווח עודכן כאן (הקורא אינו כותב עליו את סימון ההתנגשות)
 */
export async function healOpenPull({ r, pr, change, file, head, ctx }) {
  const { client, git, config, now, actor, dryRun = false } = ctx;
  if (r.publish?.hold) return { action: 'held', handled: false };
  if (!file || file.lossy) return { action: 'skipped', handled: false, reason: file ? 'non_utf8_source' : 'target_missing' };
  const ownHead = !pr.headSha || pr.headSha === r.publish.commitSha || (await isOwnCommit(client, pr.headSha, r.publish.attemptId));
  if (!ownHead) return { action: 'foreign_head', handled: false, reason: 'pr_head_moved' };
  const base = await git.loadBlob(change.baseBlobSha);
  const baseLines = base.lossy ? null : linesOf(base.content);
  let plan = planRebuild(file.content, baseLines, change);
  const count = (r.publish?.rebuilt?.count ?? 0) + 1;
  if (plan.kind === 'write' && count > MAX_REBUILDS) plan = { kind: 'none', reason: 'rebuild_limit' };
  let applied = null;
  if (plan.kind === 'write') {
    applied = applyLineChange(file.content, plan.lineIndex, plan.current, plan.newLine);
    if (applied.status !== 'applied') plan = { kind: 'none', reason: `apply_${applied.status}` };
    else if (Buffer.byteLength(applied.content, 'utf8') > MAX_API_BLOB_BYTES) plan = { kind: 'none', reason: 'large_file' };
  }
  if (dryRun) return { action: `plan_${plan.kind}`, handled: false, plan };

  if (plan.kind !== 'write') {
    const found = await fixAlreadyInMain(r, plan, ctx);
    if (found) return { action: await closeAbsorbedOpen(r, found, { now, actor, mainSha: head.commitSha }), handled: true, plan, by: found.by };
    return { action: await markUnhealable(r, plan.reason, { now, actor, graceSeconds: config.publish.healGraceSeconds }), handled: true, plan };
  }

  const blob = await client.createBlob(Buffer.from(applied.content, 'utf8'));
  const tree = await client.createTree(head.treeSha, [{ path: change.path, mode: '100644', type: 'blob', sha: blob.sha }]);
  const message = `${buildCommitMessage({ report: r, attemptId: r.publish.attemptId })}\nRebuilt-On: ${head.commitSha}`;
  const commit = await client.createCommit({ message, treeSha: tree.sha, parents: [head.commitSha] });
  // מיד לפני הכתיבה: ה-PR עדיין פתוח והראש שלו לא זז (מנהל הספרייה מיזג/סגר/דחף בינתיים → לא נוגעים)
  const now2 = await client.getPull(r.publish.prNumber);
  if (now2.state !== 'open' || now2.merged || (now2.headSha && pr.headSha && now2.headSha !== pr.headSha)) return { action: 'raced', handled: false, plan };
  const branch = r.publish.branch || now2.headRef;
  if (!branch || !branch.startsWith('corrections/') || (now2.headRef && now2.headRef !== branch)) return { action: 'skipped', handled: false, reason: 'branch_not_ours', plan };
  await client.updateRef(branch, commit.sha, { force: true });
  const rebuilt = {
    at: now, count, rule: plan.rule, mainSha: head.commitSha, blobSha: file.blobSha, lineIndex: plan.lineIndex, line: plan.current, newLine: plan.newLine,
    commitSha: commit.sha, prevCommitSha: pr.headSha ?? r.publish.commitSha ?? null,
  };
  const res = await ErrorReport.updateOne(openFence(r), {
    $set: {
      'publish.commitSha': commit.sha, 'publish.rebuilt': rebuilt, 'publish.conflictReason': null, 'publish.lastError': null,
      'publish.unhealableSince': null, 'publish.updatedAt': now,
    },
  });
  await logEvent(r._id, 'pr_rebuilt', actor, r.workflowGeneration, {
    prNumber: r.publish.prNumber, rule: plan.rule, mainSha: head.commitSha, lineIndex: plan.lineIndex, commitSha: commit.sha, prevCommitSha: rebuilt.prevCommitSha,
    recorded: res.matchedCount === 1,
  });
  return { action: 'rebuilt', handled: true, plan, commitSha: commit.sha };
}
