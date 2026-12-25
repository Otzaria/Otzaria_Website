/**
 * POST /api/app-reports/status — ציבורי: מצב ה-issue של דיווחים לפי reportId, בלי תוכן הדיווח או פרטי המדווח.
 */
import connectDBDefault from '../db.js';
import AppReport from '../../models/AppReport.js';
import { checkRateLimit } from '../rate-limit.js';
import { getClientIp } from '../client-ip.js';
import { readJsonBodyLimited } from '../corrections/report-email.js';
import { REPORT_ID_RE } from './validation.js';

// כגודל היסטוריית הנשלחים בתוכנה (maxSentReportsToKeep)
export const MAX_STATUS_REPORTS = 100;
const MAX_STATUS_BODY_BYTES = 16 * 1024;

const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

const publicStatus = (doc) => ({
  reportId: doc.reportId,
  // דיווח שמחכה לתשובת המדווח ייבדק שוב, ולכן הבדיקה שלו עוד לא הסתיימה
  issuePending: Boolean(doc.issuePending) || (doc.triage?.state === 'held' && Boolean(doc.triage.awaitingReply)),
  issueNumber: doc.issueNumber ?? null,
  issueUrl: doc.issueUrl ?? null,
  merged: Boolean(doc.mergedIntoExisting),
});

/** מזהה שאינו מוכר פשוט חסר בתשובה. */
export async function handleAppReportStatusPost(request, deps = {}) {
  const rateLimit = deps.rateLimit || ((req) => checkRateLimit(getClientIp(req), 'app-report-status', 60, 'minute'));
  if (!rateLimit(request)) return json({ error: 'Too many requests' }, 429);

  let raw;
  try {
    raw = await readJsonBodyLimited(request, MAX_STATUS_BODY_BYTES);
  } catch (err) {
    if (err?.code === 'BODY_TOO_LARGE') return json({ error: 'Body too large' }, 413);
    return json({ error: 'Invalid JSON body' }, 400);
  }
  const ids = raw?.reportIds;
  if (!Array.isArray(ids) || !ids.length || ids.length > MAX_STATUS_REPORTS
    || !ids.every((id) => typeof id === 'string' && REPORT_ID_RE.test(id))) {
    return json({ error: 'Invalid report', field: 'reportIds' }, 422);
  }

  try {
    await (deps.connectDB || connectDBDefault)();
    const docs = await AppReport.find({ reportId: { $in: ids } })
      .select('reportId issuePending issueNumber issueUrl mergedIntoExisting triage.state triage.awaitingReply').lean();
    return json({ reports: docs.map(publicStatus) });
  } catch (error) {
    console.error('App report status failed:', error?.message);
    return json({ error: 'Failed to load status' }, 500);
  }
}
