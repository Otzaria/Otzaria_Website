/**
 * השער הקשיח להעברת דיווח מהתוכנה (Otzaria_Website#322): בלי שהתיקון נפרס, אומת בפיילוט ויש דגל מפורש — אין העברה אמיתית.
 *
 * הבעיה בשער הקודם (handler.js): הוא הסתמך על דגל אחד (DEVELOPER_HUB_TRANSFER_FIX_DEPLOYED, "נפרס"), ורק על issue
 * עם תווית from-app / auto-report. פריסה אינה אימות, ו-issue עם קישור לדיווח בלי התווית עקף אותו.
 *
 * מצבים: normal (issue בלי דיווח) / pilot (שני המאגרים הם מאגרי בדיקה מיועדים) / report-real (כל שלושת הדגלים).
 */
import { isTransferFixDeployed } from '../transferQueue.js'
import { allInTestRepos, isRealReportTransferFlag, isTransferFixVerified, isTransferKilled } from './flags.js'

const REPORT_LABELS = ['from-app', 'auto-report']

/** האם ה-issue נושא דיווח מהתוכנה: תווית, או קישור דיווח (reportLink / hasReportLink) גם בלי תווית */
export function isReportBearing(issue) {
  if (!issue) return false
  if (issue.hasReportLink || issue.reportLink) return true
  return (issue.labels || []).some((l) => REPORT_LABELS.includes(String(l).toLowerCase()))
}

/**
 * @param {{ issue: { labels?: string[], hasReportLink?: boolean, reportLink?: object|null }, sourceRepo: string, targetRepo: string, env?: object }} input
 * @returns {{ allowed: boolean, mode: 'normal'|'pilot'|'report-real'|'blocked', blockers: { code: string, he: string }[] }}
 */
export function evaluateTransferGate({ issue, sourceRepo, targetRepo, env = process.env }) {
  if (isTransferKilled(env)) return { allowed: false, mode: 'blocked', blockers: [{ code: 'killed', he: 'כל הכתיבות כבויות כרגע (מתג חירום).' }] }
  if (!isReportBearing(issue)) return { allowed: true, mode: 'normal', blockers: [] }
  if (allInTestRepos([sourceRepo, targetRepo], env)) return { allowed: true, mode: 'pilot', blockers: [] }
  const blockers = []
  if (!isTransferFixDeployed(env)) blockers.push({ code: 'fix_not_deployed', he: 'תיקון ההעברה באתר (#322) עוד לא סומן כפרוס בייצור.' })
  if (!isTransferFixVerified(env)) blockers.push({ code: 'fix_not_verified', he: 'תיקון ההעברה לא אומת בפיילוט על מאגרי בדיקה (ראו 52-TRANSFER-AND-DEDUPLICATION).' })
  if (!isRealReportTransferFlag(env)) blockers.push({ code: 'real_reports_flag_off', he: 'העברת דיווח אמיתי דורשת דגל מפורש של הבעלים (DEVELOPER_HUB_TRANSFER_REAL_REPORTS).' })
  return blockers.length ? { allowed: false, mode: 'blocked', blockers } : { allowed: true, mode: 'report-real', blockers: [] }
}
