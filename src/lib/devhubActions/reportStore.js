/**
 * רשומת הדיווח באתר (AppReport) לפעולה "קישור דיווח ל-issue קיים" — האתר הוא מקור האמת שלה.
 * הקישור כותב את אותם שדות שבהם הבדיקה האוטומטית מקשרת דיווח ל-issue קיים (triage-decision.js:
 * issueNumber, issueUrl, mergedIntoExisting, issueCheckedAt:null), ורק בעדכון מותנה: הדיווח עדיין ממתין לפתיחה
 * ואינו מקושר ואינו נעול לפרסום (issuePending:true, issueNumber:null) — אחרת לא נכתב דבר (409 בתזמור). אף פעם לא doc.save().
 * בדיקת המצב הבאה של ה-issue (issueCheckedAt:null — ראשונה בתור) מעדכנת את מצבו כמו בקישור של הבדיקה האוטומטית.
 */
import AppReport from '../../models/AppReport.js'
import { getProduct, productOf } from '../app-reports/products.js'

export function createReportStore({ connect }) {
  return {
    /** {repo:'Otzaria/<name>', issueNumber, pending} — בלי שום פרט של המדווח */
    async load(reportId) {
      await connect()
      const doc = await AppReport.findOne({ reportId }).select('reportId product issueNumber issuePending').lean()
      if (!doc) return null
      return { repo: getProduct(productOf(doc)).repo, issueNumber: doc.issueNumber ?? null, pending: Boolean(doc.issuePending) && doc.issueNumber == null }
    },
    async link({ reportId, issueNumber, issueUrl }) {
      await connect()
      const now = new Date()
      // pipeline ולא dotted-set: triage הוא null בדיווח שהבדיקה האוטומטית כבויה בו, ו-"triage.state" על null נכשל ב-MongoDB.
      // $mergeObjects שומר את שדות הבדיקה הקיימים (סיכום, פסק דין, סבבים) ויוצר את התת-מסמך כשהוא חסר או null.
      // $literal: בתוך pipeline מחרוזת שמתחילה ב-$ היא שם שדה, ולכן ערכי הקלט עטופים.
      const lit = (v) => ({ $literal: v })
      const r = await AppReport.updateOne(
        { reportId, issuePending: true, issueNumber: null, $or: [{ issueLeaseUntil: null }, { issueLeaseUntil: { $lt: now } }] },
        [{ $set: {
          issueNumber: lit(issueNumber), issueUrl: lit(issueUrl), mergedIntoExisting: true, issueCheckedAt: null, issuePending: false, issueError: null,
          triage: { $mergeObjects: [
            { $cond: [{ $eq: [{ $type: '$triage' }, 'object'] }, '$triage', {}] },
            { state: lit('held'), linkedIssue: lit(issueNumber), linkedIssueRepo: null, decidedAt: lit(now), awaitingReply: false, questionsPending: false, followUp: null },
          ] },
        } }],
        { updatePipeline: true },
      )
      return r.modifiedCount === 1
    },
  }
}
