/**
 * דיווח חדש עם חתימה של issue שהועבר לריפו שאינו של מוצר (issueRepo): מחפשים לו issue פתוח לצרף אליו.
 * מוגן בדגל `attachToTransferredIssues` (APP_REPORTS_ATTACH_TO_TRANSFERRED), כבוי כברירת מחדל: צירוף כותב
 * תגובה בריפו אחר, ולכן דורש שלטוקן של האתר תהיה שם הרשאת כתיבה. בלי הדגל נפתח issue חדש באוצריא (ראו service.js).
 */
import AppReport from '../../models/AppReport.js';
import { githubForRepo } from './issue-location.js';

const MAX_CANDIDATES = 3;
// הריפו או ה-issue אינם נגישים או אינם במקום שבו חשבנו: לא מצרפים אליו, אבל גם לא תוקעים את הפרסום
export const UNREACHABLE_STATUSES = [301, 403, 404, 410];

/**
 * ה-issue הפתוח האחרון (לפי הדיווחים) עם אותה חתימה שנמצא בריפו שאינו של מוצר, או null.
 * המצב נקרא מ-GitHub ולא מהמסד, ו-issue סגור, חסר או לא נגיש לא נחשב: ממשיכים ליצירת issue חדש.
 * @param {object} sameSignature תנאי Mongo: אותו מוצר, אותה חתימה, בלי הדיווח עצמו
 * @param {object} deps
 * @returns {Promise<{repo:string, number:number, url:string, nodeId:string|null, client:object}|null>}
 */
export async function findOpenTransferredIssue(sameSignature, deps) {
  const rows = await AppReport.find({
    ...sameSignature, issueRepo: { $ne: null }, issueNumber: { $ne: null }, issueState: 'open', issueLocationStatus: null, 'triage.state': { $ne: 'held' },
  }).select('issueRepo issueNumber').sort({ createdAt: -1 }).limit(20).lean();
  const seen = new Set();
  for (const row of rows) {
    const key = `${row.issueRepo.toLowerCase()}#${row.issueNumber}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (seen.size > MAX_CANDIDATES) break;
    const client = githubForRepo(deps, row.issueRepo);
    if (!client) continue;
    try {
      const issue = await client.getIssue(row.issueNumber);
      if (issue.state === 'open') return { repo: row.issueRepo, number: row.issueNumber, url: issue.url, nodeId: issue.nodeId ?? null, client };
    } catch (err) {
      if (!UNREACHABLE_STATUSES.includes(err?.status)) throw err;
    }
  }
  return null;
}
