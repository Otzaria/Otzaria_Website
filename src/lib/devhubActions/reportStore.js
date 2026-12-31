/**
 * רשומת הדיווח באתר (AppReport) לפעולה "קישור דיווח ל-issue קיים" — האתר הוא מקור האמת שלה.
 * הקישור כותב את אותם שדות שבהם הבדיקה האוטומטית מקשרת דיווח ל-issue קיים (triage-decision.js:
 * issueNumber, issueUrl, mergedIntoExisting, issueCheckedAt:null), ורק בעדכון מותנה: הדיווח עדיין ממתין לפתיחה
 * ואינו מקושר ואינו נעול לפרסום (issuePending:true, issueNumber:null) — אחרת לא נכתב דבר (409 בתזמור). אף פעם לא doc.save().
 * בדיקת המצב הבאה של ה-issue (issueCheckedAt:null — ראשונה בתור) מעדכנת את מצבו כמו בקישור של הבדיקה האוטומטית.
 */
import AppReport from '../../models/AppReport.js'
import { getProduct, productOf } from '../app-reports/products.js'
import { locationFilter, repoOf } from '../app-reports/transfer.js'

const ORG = 'Otzaria'
const shortName = (repo) => String(repo || '').split('/').pop()

const VERIFY_FIELDS = 'reportId product issueRepo issueNumber issueNodeId issueState issueUrl locationHistory contentHash contactLog.direction fileIds notifiedClosedAt'
const stateOf = (doc) => (doc.issueState === 'closed' ? 'closed' : 'open')
const filesCount = (doc) => (doc.fileIds?.diagnostics ? 1 : 0) + (doc.fileIds?.errors ? 1 : 0) + (doc.fileIds?.minidump ? 1 : 0) + (doc.fileIds?.images?.length || 0)
const contactCount = (doc) => doc.contactLog?.length || 0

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
    async contactOptions({ repo, number, nodeId }) {
      await connect()
      const docs = await AppReport.find({ ...locationFilter(repo, number), issueNodeId: nodeId,
        reporterEmail: { $type: 'string', $ne: '' }, unsubscribed: { $ne: true } })
        .select('reportId').sort({ reportId: 1 }).limit(50).lean()
      return docs.map(({ reportId }) => ({ reportId }))
    },
    async byLocation(repo, number) {
      await connect()
      const doc = await AppReport.findOne(locationFilter(`${ORG}/${shortName(repo)}`, number)).select('reportId locationHistory').lean()
      if (!doc) return null
      const history = (doc.locationHistory || []).map((h) => ({ repo: shortName(h.repo), number: h.issueNumber, movedAt: h.movedAt ? new Date(h.movedAt).toISOString() : null }))
      return { reportId: doc.reportId, history }
    },
    /**
     * בסיס ההשוואה של האימות אחרי העברה (transfer-verify), נשמר ב-snapshot של התצוגה המקדימה: ספירות וחתימת תוכן של הדיווח,
     * והדיווחים הזרים שכבר יושבים באותו מספר במאגר היעד. מזהים וספירות בלבד — בלי תוכן ובלי פרטי מדווח. null — הדיווח לא נמצא.
     */
    async verificationBaseline(reportId, { targetRepo, sourceNumber }) {
      await connect()
      const doc = await AppReport.findOne({ reportId }).select(VERIFY_FIELDS).lean()
      if (!doc) return null
      const others = await AppReport.find({ ...locationFilter(`${ORG}/${shortName(targetRepo)}`, sourceNumber), reportId: { $ne: reportId } }).select(VERIFY_FIELDS).lean()
      return {
        filesCount: filesCount(doc), contactLogCount: contactCount(doc), contentHash: doc.contentHash ?? null, status: stateOf(doc),
        bystanders: others.map((o) => ({ reportId: o.reportId, contactLogCount: contactCount(o) })),
      }
    },
    /**
     * הנתונים ש-verifyTransferOutcome צריך מצד האתר אחרי ההעברה (before / report / notifications / bystander). null כשאין בסיס השוואה
     * ב-snapshot או שהדיווח נעלם: האימות נכשל סגור (503 report_data_missing), ולא "עובר" על נתון חסר.
     * הודעות: מייל סגירה נרשם בדיווח (notifiedClosedAt, נתפס אטומית לפני השליחה); כאן נבדקים הדיווח עצמו והדיווח הזר.
     * @returns {Promise<{ before: object, report: object, notifications: { reportId: string, kind: string, at: string|null }[], bystander: object|null }|null>}
     */
    async verificationData(snapshot, _location) {
      const baseline = snapshot?.reportBaseline
      if (!snapshot?.reportId || !baseline) return null
      await connect()
      const doc = await AppReport.findOne({ reportId: snapshot.reportId }).select(VERIFY_FIELDS).lean()
      if (!doc) return null
      const notified = (d) => (d.notifiedClosedAt ? [{ reportId: d.reportId, kind: 'closure', at: new Date(d.notifiedClosedAt).toISOString() }] : [])
      const notifications = notified(doc)
      let bystander = null
      for (const b of baseline.bystanders || []) {
        const other = await AppReport.findOne({ reportId: b.reportId }).select(VERIFY_FIELDS).lean()
        if (!other) continue
        notifications.push(...notified(other))
        const current = { reportId: other.reportId, status: stateOf(other), contactLogCount: contactCount(other), expectedContactLogCount: b.contactLogCount }
        if (!bystander || current.status !== 'open' || current.contactLogCount !== current.expectedContactLogCount) bystander = current
      }
      return {
        before: { reportId: snapshot.reportId, historyLength: snapshot.historyLength ?? 0, filesCount: baseline.filesCount, contactLogCount: baseline.contactLogCount, contentHash: baseline.contentHash ?? null, status: baseline.status },
        report: {
          reportId: doc.reportId, repo: shortName(repoOf(doc)), number: doc.issueNumber, nodeId: doc.issueNodeId ?? null,
          history: (doc.locationHistory || []).map((h) => ({ repo: shortName(h.repo), number: h.issueNumber })),
          filesCount: filesCount(doc), contactLogCount: contactCount(doc), contentHash: doc.contentHash ?? null, status: stateOf(doc),
        },
        notifications, bystander,
      }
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
