/**
 * נתוני האימות של העברת issue (reportStore.verificationBaseline / verificationData), מול MongoDB אמיתי: לפני ההעברה נשמרים בסיסי ההשוואה
 * (ספירות וחתימה, בלי פרטי מדווח), ואחריה האימות (verify.js) קורא את מצב הדיווח, הודעות הסגירה והדיווח הזר באותו מספר.
 * בלי בסיס השוואה — null (האימות נכשל סגור). הרצה: npm run test:node
 */
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import AppReport from '../../models/AppReport.js'
import { startMongo } from '../corrections/testing/mongo.js'
import { relocateIssue } from '../app-reports/transfer.js'
import { verifyTransferOutcome } from '../devhub/transfer/verify.js'
import { createReportStore } from './reportStore.js'

let db
before(async () => { db = await startMongo() })
after(async () => { if (!db.skip) await db.stop() })
beforeEach(async () => { if (!db.skip) await db.reset() })

const reports = createReportStore({ connect: async () => {} })
let seq = 0
const base = (o = {}) => ({ type: 'bug', trigger: 'manual', title: 't', contentHash: `h${++seq}`, issuePending: false, ...o })
const OURS = base({ reportId: 'rep-1', contentHash: 'hash-ours', issueRepo: 'Otzaria/xfer-a', issueNumber: 5, issueUrl: 'https://github.com/Otzaria/xfer-a/issues/5', issueNodeId: 'I_5', issueState: 'open', contactLog: [{ direction: 'out', subject: 's', message: 'm' }, { direction: 'in', subject: 's', message: 'm' }], fileIds: { images: [{ gridfsId: '66b000000000000000000001', mimeType: 'image/png', publicToken: 'tok-1' }] } })
const BYSTANDER = base({ reportId: 'rep-9', issueRepo: 'Otzaria/xfer-b', issueNumber: 5, issueUrl: 'https://github.com/Otzaria/xfer-b/issues/5', issueState: 'open', contactLog: [{ direction: 'out', subject: 'x', message: 'y' }] })

const PREVIEW = { sourceRepo: 'xfer-a', sourceNumber: 5, reportId: 'rep-1', historyLength: 0 }
const ISSUE_AFTER = { repo: 'xfer-b', number: 9, nodeId: 'I_9', state: 'open', labels: ['bug'], assignees: [], commentsCount: 2, projectItems: [] }
const EXPECTED = { targetRepo: 'xfer-b', keepLabels: ['bug'], keepAssignees: [], projectNumbers: [], projectStatuses: {}, commentsCount: 2 }

async function snapshot() {
  return { ...PREVIEW, reportBaseline: await reports.verificationBaseline('rep-1', { targetRepo: 'xfer-b', sourceNumber: 5 }) }
}
const verify = async (snap, loc = { repo: 'xfer-b', number: 9 }) => {
  const data = await reports.verificationData(snap, loc)
  return { data, result: data && verifyTransferOutcome({ expected: EXPECTED, before: { repo: 'xfer-a', number: 5, nodeId: 'I_5', commentsCount: 2, report: data.before }, after: { issue: ISSUE_AFTER, oldUrlRedirectsTo: loc, report: data.report, notifications: data.notifications, bystander: data.bystander } }) }
}

test('baseline: ספירות וחתימה בלבד, ודיווח זר באותו מספר במאגר היעד', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create([OURS, BYSTANDER])
  const b = await reports.verificationBaseline('rep-1', { targetRepo: 'xfer-b', sourceNumber: 5 })
  assert.deepEqual([b.filesCount, b.contactLogCount, b.contentHash, b.status], [1, 2, 'hash-ours', 'open'])
  assert.deepEqual(b.bystanders, [{ reportId: 'rep-9', contactLogCount: 1 }])
  assert.doesNotMatch(JSON.stringify(b), /@|m"|message/)
  assert.equal(await reports.verificationBaseline('missing', { targetRepo: 'xfer-b', sourceNumber: 5 }), null)
})

test('אחרי העברה תקינה: האימות המלא עובר (אפס כשלים ואפס "לא ידוע"), גם עם דיווח זר באותו מספר ביעד', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create([OURS, BYSTANDER])
  const snap = await snapshot()
  await relocateIssue({ repo: 'Otzaria/xfer-a', number: 5 }, { repo: 'Otzaria/xfer-b', number: 9, nodeId: 'I_9' }, { source: 'test' })
  const { result } = await verify(snap)
  assert.equal(result.ok, true, JSON.stringify(result.checks.filter((c) => c.status !== 'pass' && c.status !== 'skipped')))
  assert.equal(result.checks.find((c) => c.id === 'report_link').status, 'pass')
  assert.equal(result.checks.find((c) => c.id === 'logs_preserved').status, 'pass')
  assert.equal(result.checks.find((c) => c.id === 'no_wrong_notification').status, 'pass')
})

test('אחרי ההעברה: הדיווח לא הועבר בפועל — כשל בקישור הדיווח', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create([OURS])
  const snap = await snapshot()
  const { result } = await verify(snap)
  assert.equal(result.ok, false)
  assert.equal(result.checks.find((c) => c.id === 'report_link').status, 'fail')
})

test('מייל סגירה שנשלח לדיווח הזר, שינוי ביומן הפניות שלו או סגירתו — האימות נכשל', async (t) => {
  if (db.skip) return t.skip(db.skip)
  for (const [name, change] of [
    ['נשלח מייל סגירה לדיווח הזר', { $set: { notifiedClosedAt: new Date() } }],
    ['יומן הפניות של הזר השתנה', { $push: { contactLog: { direction: 'out', subject: 'z', message: 'z' } } }],
    ['הדיווח הזר נסגר', { $set: { issueState: 'closed' } }],
  ]) {
    await db.reset()
    await AppReport.create([OURS, BYSTANDER])
    const snap = await snapshot()
    await relocateIssue({ repo: 'Otzaria/xfer-a', number: 5 }, { repo: 'Otzaria/xfer-b', number: 9, nodeId: 'I_9' }, { source: 'test' })
    await AppReport.updateOne({ reportId: 'rep-9' }, change)
    const { result } = await verify(snap)
    assert.equal(result.checks.find((c) => c.id === 'no_wrong_notification').status, 'fail', name)
    assert.equal(result.ok, false, name)
  }
})

test('מייל סגירה למדווח כש-issue לא סגור, או אובדן צרופות / יומן פניות — נכשל', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create([OURS])
  const snap = await snapshot()
  await relocateIssue({ repo: 'Otzaria/xfer-a', number: 5 }, { repo: 'Otzaria/xfer-b', number: 9, nodeId: 'I_9' }, { source: 'test' })
  await AppReport.updateOne({ reportId: 'rep-1' }, { $set: { notifiedClosedAt: new Date(), 'fileIds.images': [] }, $pop: { contactLog: 1 } })
  const { result } = await verify(snap)
  assert.equal(result.checks.find((c) => c.id === 'no_wrong_notification').status, 'fail')
  assert.equal(result.checks.find((c) => c.id === 'logs_preserved').status, 'fail')
})

test('בלי בסיס השוואה בתצוגה המקדימה, או בלי הדיווח — null (נכשל סגור); רק מזהים בלי תוכן', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create([OURS])
  assert.equal(await reports.verificationData(PREVIEW, { repo: 'xfer-b', number: 9 }), null)
  assert.equal(await reports.verificationData({ ...PREVIEW, reportBaseline: { filesCount: 1, contactLogCount: 2, contentHash: 'x', status: 'open', bystanders: [] }, reportId: 'gone' }, { repo: 'xfer-b', number: 9 }), null)
  const snap = await snapshot()
  const data = await reports.verificationData(snap, { repo: 'xfer-b', number: 9 })
  assert.doesNotMatch(JSON.stringify(data), /reporterEmail|description|message/)
})
