/**
 * תור הדיווחים מהתוכנה שעוד לא הגיעו ל-GitHub (או שעוכבו) — לאזור המפתחים, מפתח ומנהל כללי בלבד.
 * קורא את אותם נתונים כמו מסך הניהול (/library/admin/app-reports) ומקשר אליו; אינו משנה דבר.
 *
 * פרטיות: נבחרים רק השדות שברשימה (FIELDS) — בלי כתובת המייל של המדווח, בלי ההתכתבות איתו, בלי
 * replyToken ובלי קבצים. אין כאן שום דרך להגיע לפרטי קשר.
 */
import AppReport from '../../models/AppReport.js'
import { productOf } from '../app-reports/products.js'
import { reportIssueRef } from './reportIssueRef.js'
import { reportRepoFilter } from './reportRepoFilter.js'
export { TRIAGE_BUCKETS, REPORT_TYPES } from './triageLabels.js'

export const TRIAGE_QUEUE_LIMIT = 200

const FIELDS = 'reportId product type trigger title appVersion platform createdAt issuePending issueError issueAttemptAt issueNumber issueRepo locationHistory.product triage.state triage.deadline triage.runs triage.verdict triage.awaitingReply triage.linkedIssue triage.linkedIssueRepo'

/** לאיזה סל שייך דיווח (טהור) */
export function triageBucket(doc, now = new Date()) {
  const t = doc.triage
  if (t?.state === 'held') return 'held'
  if (t?.awaitingReply) return 'awaiting-reply'
  if (t?.state === 'pending' && t.deadline && new Date(t.deadline) > now) return 'auto-triage'
  if (doc.issueError) return 'publish-error'
  return 'pending-publish'
}

/** זהות הקישור הקודם נשמרת גם אחרי בדיקה חוזרת שמאפסת את המיקום החי. */
function linkedIssueRef(doc) {
  const number = doc.triage?.linkedIssue
  if (!Number.isInteger(number) || number <= 0) return null
  if (doc.triage.linkedIssueRepo) return reportIssueRef({ issueRepo: doc.triage.linkedIssueRepo }, number)
  if (doc.triage.state === 'held' && doc.issueNumber === number) return reportIssueRef(doc, number)
  // ברשומות ישנות שהועברו וחסרה בהן זהות הקישור אי אפשר להסיק ריפו ממספר בלבד.
  if (doc.locationHistory?.length) return null
  return reportIssueRef({ product: doc.product }, number)
}

/** שורת תצוגה — רשימה סגורה של שדות; שום שדה אחר מהמסמך לא עובר */
export function toTriageRow(doc, now = new Date()) {
  const linked = linkedIssueRef(doc)
  return {
    reportId: doc.reportId,
    product: productOf(doc),
    type: doc.type,
    trigger: doc.trigger,
    title: doc.title,
    appVersion: doc.appVersion || '',
    platform: doc.platform || '',
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : null,
    bucket: triageBucket(doc, now),
    hasError: Boolean(doc.issueError),
    triageRuns: doc.triage?.runs || 0,
    linkedIssue: doc.triage?.linkedIssue ?? null,
    linkedIssueRepo: linked?.repo ?? null,
    linkedIssueUrl: linked?.url ?? null,
    adminUrl: `/library/admin/app-reports/${encodeURIComponent(doc.reportId)}`,
  }
}

/** הדיווחים שעוד לא נפתחו ב-GitHub (issuePending) או שעוכבו בבדיקה — מהחדש לישן */
export async function listDevhubTriageQueue({ now = new Date(), limit = TRIAGE_QUEUE_LIMIT, allowedRepos = null } = {}) {
  // held — גם כשיש לו מספר (issue מקושר שאליו צורף): לא נפתח issue משלו, וההחלטה ("פתח בכל זאת") במסך הניהול
  const q = reportRepoFilter({ $or: [{ issuePending: true, issueNumber: null }, { 'triage.state': 'held' }] }, allowedRepos, { includeLinked: true })
  const [docs, total] = await Promise.all([
    AppReport.find(q).select(FIELDS).sort({ createdAt: -1 }).limit(limit).lean(),
    AppReport.countDocuments(q),
  ])
  return { rows: docs.map((d) => toTriageRow(d, now)), total }
}
