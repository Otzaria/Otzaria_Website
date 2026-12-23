/**
 * עזרי אחסון משותפים: מזהים, יומן פעולות, ומעברים מותני-גרסה על מסמך הדיווח.
 * כל מעבר מצב = findOneAndUpdate יחיד שהתנאי שלו בשאילתה (§5.2).
 */
import { randomUUID } from 'crypto';
import CorrectionEvent from '../../models/CorrectionEvent.js';

export const newId = (prefix) => `${prefix}_${randomUUID().replace(/-/g, '')}`;

export const WORKER_ACTOR = Object.freeze({ kind: 'worker' });
export const userActor = (u) => ({ kind: 'user', id: u?._id ?? null, name: u?.name ?? null });

/** רישום ביומן — כשל ברישום לא מפיל את הפעולה עצמה. */
export async function logEvent(reportId, type, actor, generation = null, data = null) {
  try {
    await CorrectionEvent.create({
      report: reportId, type, actorKind: actor.kind, actorId: actor.id ?? null, actorName: actor.name ?? null, generation, data,
    });
  } catch (err) {
    console.error('[corrections] event log failed:', err?.message);
  }
}

export function currentRevisionOf(r) {
  if (!Array.isArray(r?.proposals) || !r.proposals.length) return null;
  return r.proposals.find((p) => p.revision === r.currentRevision) || null;
}

/** עדכון שמכניס את הדיווח לתור הידני (ומבטל בדיקה אוטומטית ממתינה). */
export function manualQueueSet(reason, now) {
  return {
    'manual.status': 'queued',
    'manual.handoffReason': reason,
    'manual.queuedAt': now,
    'manual.assignee': null,
    'manual.assigneeName': null,
    'manual.claimedAt': null,
    'manual.leaseExpiresAt': null,
    'dispatch.verify': false,
    'verification.activeJob': null, // מסלול ידני = אין משימת בדיקה פעילה; החלטה מאוחרת אינה נכתבת
    status: 'pending',
    assignedTo: null,
  };
}

/**
 * שליחה מחודשת לשירות הבדיקה: בקשה חדשה ב-outbox, יציאה מהתור הידני, וביטול אישור ופרסום שלא התחילו. עדכון אחד
 * לפעולת המתנדב (resubmitToService ב-volunteer.js) ולסקריפט התור הישן (resubmit-backlog.js) — שניהם כותבים אותו מעבר.
 */
export function resubmitToServiceUpdate(config) {
  return {
    $set: {
      'verification.status': 'queued', 'verification.requestId': newId('req'), 'verification.requestedScope': config.verify.requestedScope,
      'verification.attempts': 0, 'verification.lastError': null, 'verification.lastErrorClass': null, 'verification.activeJob': null, 'dispatch.verify': true,
      'manual.status': 'none', 'manual.assignee': null, 'manual.assigneeName': null, 'manual.leaseExpiresAt': null, 'manual.handoffReason': null,
      'approval.authority': 'none', 'approval.scope': 'none', 'approval.changeId': null, 'publish.status': 'not_ready', 'dispatch.publish': false,
      // התנגשות של אישור קודם אינה מתארת את הבדיקה החדשה (labels.js מציג אותה כ"התנגשות")
      'publish.conflictReason': null, resolvedSource: null, status: 'pending', assignedTo: null,
    },
    $inc: { workflowGeneration: 1 },
  };
}

export const ALREADY_APPLIED_MESSAGE = 'השורה במקור כבר זהה לשורה המוצעת';
const EDIT_APPLIED_MESSAGE = 'התיקון שהוצע כבר נמצא בשורה שבמקור';
/** ההודעה בסגירה: שורה זהה להצעה, או שורה שהתיקון נמצא בה לצד הבדלים אחרים (תגיות, תיקונים אחרים). */
export const alreadyAppliedMessage = (source) => (['tags', 'edited'].includes(source?.matchBasis) ? EDIT_APPLIED_MESSAGE : ALREADY_APPLIED_MESSAGE);
/**
 * סגירת "כבר תוקן" שאומתה מול המקור (already-applied.js), בלי שירות ובלי קומיט. עדכון אחד ל-worker (closeAlreadyApplied)
 * ולסקריפט האיתור מחדש (relocate-backlog.js).
 */
export function alreadyAppliedUpdate({ revision, generation, now, decisionId = newId('dec'), message = ALREADY_APPLIED_MESSAGE }) {
  return {
    $set: {
      state: 'closed_already_fixed', status: 'resolved', 'publish.status': 'skipped_already_fixed', closedAt: now, resolvedAt: now,
      closeReason: 'source_already_applied', 'publish.conflictReason': null, 'manual.status': 'none', 'verification.status': 'not_requested', 'dispatch.verify': false, assignedTo: null,
      'verification.activeJob': null,
    },
    $inc: { workflowGeneration: 1 },
    $push: {
      decisions: { decisionId, source: 'system', decision: 'already_fixed', reasonCode: 'already_applied', message, revision, generation, at: now },
    },
  };
}

/** מסנן לדיווחים פתוחים. דיווח ישן בלי state אינו נראה עד שמריצים migration (דף הבריאות מתריע). */
export const OPEN_FILTER = { state: 'open' };
