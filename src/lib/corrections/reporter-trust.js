/**
 * מדווח אמין: אנשים אישרו מספיק דיווחים קודמים שלו, וכמעט לא דחו. לשירות הבדיקה נשלח הדגל בלבד (report.reporter_trusted), בלי
 * כתובת ובלי מספרים. הדגל אינו מאשר כלום: הבודק דורש ראיה תומכת גם ממדווח אמין, והאישור נפתח כ-PR (trial_rule).
 * הכתובת בדיווח אינה מאומתת (דיווח מהתוכנה נשלח בלי התחברות), ולכן אין לבסס על הדגל אישור בלי ראיה או קומיט ישיר.
 */
import ErrorReport from '../../models/ErrorReport.js';
import User from '../../models/User.js';
import { normalizeEmailInput, storedEmailPattern, validateEmail } from '../validation-utils.js';

export const TRUST_MIN_APPROVED = 30;
// דחייה אחת לכל היותר על כל 40 אישורים (עד 39 אישורים — אף דחייה)
export const TRUST_APPROVED_PER_REJECTION = 40;

/** הכתובת לחישוב, או null לדיווח אנונימי (`.invalid` — כתובת ברירת המחדל של דיווח בלי מייל). */
export function trustEmail(report) {
  const email = normalizeEmailInput(report?.senderEmail).toLowerCase();
  return email && !email.endsWith('.invalid') && validateEmail(email).isValid ? email : null;
}

export const isTrustedRecord = ({ approved, rejected }) => approved >= TRUST_MIN_APPROVED && rejected * TRUST_APPROVED_PER_REJECTION <= approved;

/**
 * ההכרעות של אנשים על הדיווחים הסגורים: אישור שפורסם או "כבר תוקן" של מתנדב — אישור; דיווח שנדחה אחרי שאדם הכריע בו (גם PR
 * שמנהל הספרייה דחה) — דחייה. הכרעות השירות אינן נספרות (שלא יזין את עצמו), וגם לא הכרעה של המדווח על דיווח שלו.
 */
export function reporterRecord(reports, ownIds = new Set()) {
  const rec = { approved: 0, rejected: 0 };
  for (const r of reports) {
    const human = (r.decisions || []).filter((d) => d.source === 'volunteer' && !d.stale).at(-1);
    if (!human || (human.actorId && ownIds.has(String(human.actorId)))) continue;
    if (r.state === 'closed_rejected') rec.rejected++;
    else if ((r.state === 'closed_published' && human.decision === 'approved') || (r.state === 'closed_already_fixed' && human.decision === 'already_fixed')) rec.approved++;
  }
  return rec;
}

/** האם המדווח אמין כרגע. כל כשל → false: הדיווח נבדק כמו של כל אחד. */
export async function isTrustedReporter(report) {
  const email = trustEmail(report);
  if (!email) return false;
  try {
    const pattern = storedEmailPattern(email);
    const [reports, own] = await Promise.all([
      ErrorReport.find({ senderEmail: pattern, state: { $in: ['closed_published', 'closed_already_fixed', 'closed_rejected'] } })
        .select('state decisions.source decisions.decision decisions.stale decisions.actorId').lean(),
      User.find({ email: pattern }).select('_id').lean(),
    ]);
    return isTrustedRecord(reporterRecord(reports, new Set(own.map((u) => String(u._id)))));
  } catch (err) {
    console.error('[corrections-trust] lookup failed:', err?.name || 'error');
    return false;
  }
}
