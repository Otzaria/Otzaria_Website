/**
 * המיקום הנוכחי של ה-issue של דיווח מהתוכנה (ריפו מלא + מספר + קישור), לתורי אזור המפתחים ולפעולות.
 * מספר issue לבדו אינו מזהה: אחרי Transfer issue (#322) אותו מספר הוא issue אחר בריפו אחר, וה-issue יכול לשבת בריפו שאינו
 * של אף מוצר (issueRepo). הכלל זהה ל-repoOf שב-app-reports/transfer.js — הועתק לכאן כדי שהקובץ יישאר טהור (בלי מודל ה-DB)
 * וניתן יהיה לייבא אותו גם מרכיבי לקוח. הקישור נגזר מהריפו והמספר ולא נקרא מ-issueUrl, כדי שלא יסתור אותם.
 */
import { getProduct, productOf } from '../app-reports/products.js'

/** הריפו (owner/name) שבו נמצא ה-issue של הדיווח עכשיו: issueRepo (ריפו שאינו של מוצר), אחרת הריפו של המוצר. */
export const currentRepoOf = (doc) => doc?.issueRepo || getProduct(productOf(doc)).repo

/** קישור ל-issue בריפו מלא (owner/name). */
export const issueLink = (repo, number) => `https://github.com/${repo}/issues/${number}`

/**
 * @param {object|null|undefined} doc מסמך AppReport (product, issueRepo, issueNumber)
 * @param {number|null} [number] מספר ה-issue; ברירת מחדל doc.issueNumber
 * @returns {{repo:string, number:number, url:string}|null} null כשאין מספר
 */
export function reportIssueRef(doc, number = doc?.issueNumber) {
  if (!Number.isInteger(number) || number <= 0) return null
  const repo = currentRepoOf(doc)
  return { repo, number, url: issueLink(repo, number) }
}

/** שם הריפו בלי הארגון, לתצוגה (Otzaria/otzaria-library → otzaria-library). */
export const shortRepo = (repo) => (typeof repo === 'string' ? repo.split('/').pop() : '')
