/**
 * קישור דיווח ל-issue קיים (reportStore.link), מול MongoDB אמיתי: דיווח שאין לו תת-מסמך triage (null — הצורה כשהבדיקה
 * האוטומטית כבויה) מקושר בלי שגיאת MongoDB, ושדות בדיקה קיימים לא נדרסים. הרצה: npm run test:node
 */
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import AppReport from '../../models/AppReport.js'
import { startMongo } from '../corrections/testing/mongo.js'
import { createReportStore } from './reportStore.js'

let db
before(async () => { db = await startMongo() })
after(async () => { if (!db.skip) await db.stop() })
beforeEach(async () => { if (!db.skip) await db.reset() })

const reports = createReportStore({ connect: async () => {} })
let seq = 0
const base = (o = {}) => ({ reportId: 'r-1', type: 'bug', trigger: 'manual', title: 't', contentHash: `h${++seq}`, ...o })
const LINK = { reportId: 'r-1', issueNumber: 9, issueUrl: 'https://github.com/Otzaria/otzaria/issues/9' }

test('link: דיווח בלי תת-מסמך triage (null) מקושר, ו-triage נוצר', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create(base({ issuePending: true }))
  assert.equal((await AppReport.findOne({ reportId: 'r-1' }).lean()).triage, null)
  assert.equal(await reports.link(LINK), true)
  const doc = await AppReport.findOne({ reportId: 'r-1' }).lean()
  assert.deepEqual([doc.issueNumber, doc.issuePending, doc.mergedIntoExisting, doc.triage.state, doc.triage.linkedIssue, doc.triage.awaitingReply, doc.triage.questionsPending, doc.triage.followUp], [9, false, true, 'held', 9, false, false, null])
  assert.ok(doc.triage.decidedAt instanceof Date)
  assert.equal(await reports.link({ ...LINK, issueNumber: 10 }), false, 'דיווח שכבר קושר אינו נכתב שוב')
})

test('link: דיווח שבו השדה triage חסר לגמרי מקושר גם הוא', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create(base({ issuePending: true }))
  await AppReport.collection.updateOne({ reportId: 'r-1' }, { $unset: { triage: '' } })
  assert.equal('triage' in (await AppReport.collection.findOne({ reportId: 'r-1' })), false)
  assert.equal(await reports.link(LINK), true)
  const doc = await AppReport.findOne({ reportId: 'r-1' }).lean()
  assert.deepEqual([doc.issueNumber, doc.triage.state, doc.triage.linkedIssue], [9, 'held', 9])
})

test('link: triage קיים לא נדרס — שדות הבדיקה (סיכום, פסק דין, מספר סבבים) נשמרים', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create(base({ issuePending: true, triage: { state: 'pending', runs: 2, verdict: 'duplicate', summary: 'סיכום הבדיקה', awaitingReply: true, questionsPending: true, followUp: { status: 'pending', assign: true } } }))
  assert.equal(await reports.link(LINK), true)
  const t2 = (await AppReport.findOne({ reportId: 'r-1' }).lean()).triage
  assert.deepEqual([t2.state, t2.linkedIssue, t2.awaitingReply, t2.questionsPending, t2.followUp], ['held', 9, false, false, null])
  assert.deepEqual([t2.runs, t2.verdict, t2.summary], [2, 'duplicate', 'סיכום הבדיקה'])
})

test('link: קישור חדש אחרי בדיקה חוזרת מנקה ריפו של קישור קודם', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create(base({ issuePending: true, triage: { state: 'pending', linkedIssue: 8, linkedIssueRepo: 'Otzaria/otzaria-library' } }))
  assert.equal(await reports.link(LINK), true)
  const doc = await AppReport.findOne({ reportId: 'r-1' }).lean()
  assert.equal(doc.triage.linkedIssue, 9)
  assert.equal(doc.triage.linkedIssueRepo, null)
})
