/**
 * רשומת הדיווח באתר (AppReport) לפעולה "קישור דיווח ל-issue קיים" — האתר הוא מקור האמת שלה.
 * הקישור כותב את אותם שדות שבהם הבדיקה האוטומטית מקשרת דיווח ל-issue קיים (triage-decision.js:
 * issueNumber, issueUrl, mergedIntoExisting, issueCheckedAt:null), ורק בעדכון מותנה: הדיווח עדיין ממתין לפתיחה
 * ואינו מקושר ואינו נעול לפרסום (issuePending:true, issueNumber:null) — אחרת לא נכתב דבר (409 בתזמור). אף פעם לא doc.save().
 * בדיקת המצב הבאה של ה-issue (issueCheckedAt:null — ראשונה בתור) מעדכנת את מצבו כמו בקישור של הבדיקה האוטומטית.
 */
import AppReport from '../../models/AppReport.js'
import { getProduct, productOf } from '../app-reports/products.js'
import { locationFilter } from '../app-reports/transfer.js'

const ORG = 'Otzaria'
const shortName = (repo) => String(repo || '').split('/').pop()

export function createReportStore({ connect }) {
  return {
    /** {repo:'Otzaria/<name>', issueNumber, pending} — בלי שום פרט של המדווח */
    async load(reportId) {
      await connect()
      const doc = await AppReport.findOne({ reportId }).select('reportId product issueNumber issuePending').lean()
      if (!doc) return null
      return { repo: getProduct(productOf(doc)).repo, issueNumber: doc.issueNumber ?? null, pending: Boolean(doc.issuePending) && doc.issueNumber == null }
    },
    /**
     * הדיווח שה-issue שלו נמצא עכשיו ב-repo#number (שם קצר של מאגר ב-Otzaria), או null. רק מזהה והיסטוריית מיקומים — בלי פרטי המדווח.
     * @returns {Promise<{reportId:string, history:{repo:string, number:number, movedAt:string|null}[]}|null>}
     */
    async byLocation(repo, number) {
      await connect()
      const doc = await AppReport.findOne(locationFilter(`${ORG}/${shortName(repo)}`, number)).select('reportId locationHistory').lean()
      if (!doc) return null
      const history = (doc.locationHistory || []).map((h) => ({ repo: shortName(h.repo), number: h.issueNumber, movedAt: h.movedAt ? new Date(h.movedAt).toISOString() : null }))
      return { reportId: doc.reportId, history }
    },
    async link({ reportId, issueNumber, issueUrl }) {
      await connect()
      const now = new Date()
      const r = await AppReport.updateOne(
        { reportId, issuePending: true, issueNumber: null, $or: [{ issueLeaseUntil: null }, { issueLeaseUntil: { $lt: now } }] },
        { $set: { issueNumber, issueUrl, mergedIntoExisting: true, issueCheckedAt: null, issuePending: false, issueError: null, 'triage.state': 'held', 'triage.linkedIssue': issueNumber, 'triage.decidedAt': now, 'triage.awaitingReply': false, 'triage.questionsPending': false, 'triage.followUp': null } },
      )
      return r.modifiedCount === 1
    },
  }
}
