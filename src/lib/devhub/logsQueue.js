/**
 * "לוגים ואבחון" באזור המפתחים — מפתח ומנהל כללי בלבד. אין כאן עותק של הלוגים ואין דרך חדשה להגיע אליהם:
 * רשימה קצרה של הדיווחים האחרונים שצורפו להם קבצים (אבחון, שגיאות, קובץ קריסה), וכל שורה מקשרת למסך הדיווח
 * הקיים בניהול (/library/admin/app-reports/<id>), שם ההורדה, תצוגת האבחון ויצירת הקשר עם המדווח.
 *
 * פרטיות: נבחרים רק השדות שב-FIELDS — בלי כתובת המייל, בלי ההתכתבות, בלי replyToken ובלי מזהי הקבצים
 * (gridfsId); מהקבצים עובר רק "יש / אין" וגודל. הפנייה למדווח — רק דרך המנגנון הקיים במסך הדיווח
 * ("שלח הודעה למדווח"), שבו המייל עצמו גלוי למנהל כללי בלבד.
 */
import AppReport from '../../models/AppReport.js'
import { productOf } from '../app-reports/products.js'
import { reportIssueRef } from './reportIssueRef.js'
import { reportRepoFilter } from './reportRepoFilter.js'

export const LOGS_LIMIT = 30
export const APP_REPORTS_ADMIN = '/library/admin/app-reports'

const FIELDS = 'reportId product type title appVersion platform createdAt issueNumber issueRepo fileIds.diagnostics.size fileIds.errors.size fileIds.minidump.size'
const KINDS = ['diagnostics', 'errors', 'minidump']
export const FILE_LABELS = Object.freeze({ diagnostics: 'אבחון (diagnostics.json)', errors: 'יומן שגיאות', minidump: 'קובץ קריסה (minidump)' })

/** שורת תצוגה — רשימה סגורה של שדות (טהור) */
export function toLogRow(doc) {
  const ref = reportIssueRef(doc)
  const files = KINDS.filter((k) => doc.fileIds?.[k]).map((k) => ({ kind: k, size: Number(doc.fileIds[k].size) || 0 }))
  return {
    reportId: doc.reportId,
    product: productOf(doc),
    type: doc.type,
    title: doc.title,
    appVersion: doc.appVersion || '',
    platform: doc.platform || '',
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : null,
    issueNumber: doc.issueNumber ?? null,
    // המיקום הנוכחי של ה-issue: אחרי Transfer אותו מספר הוא issue בריפו אחר
    issueRepo: ref?.repo ?? null,
    issueUrl: ref?.url ?? null,
    files,
    adminUrl: `${APP_REPORTS_ADMIN}/${encodeURIComponent(doc.reportId)}`,
  }
}

/** הדיווחים האחרונים שיש להם לפחות קובץ אבחון אחד — מהחדש לישן */
export async function listDevhubLogReports({ limit = LOGS_LIMIT, allowedRepos = null } = {}) {
  const q = reportRepoFilter({ $or: KINDS.map((k) => ({ [`fileIds.${k}.gridfsId`]: { $ne: null } })) }, allowedRepos)
  const [docs, total] = await Promise.all([
    AppReport.find(q).select(FIELDS).sort({ createdAt: -1 }).limit(limit).lean(),
    AppReport.countDocuments(q),
  ])
  return { rows: docs.map(toLogRow), total }
}
