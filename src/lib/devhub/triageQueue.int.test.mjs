/**
 * תור הדיווחים מהתוכנה באזור המפתחים (triageQueue.js), מול MongoDB אמיתי (mongodb-memory-server).
 * העיקר: הסלים, ושאף פרט קשר של המדווח (מייל, התכתבות, replyToken) לא יוצא. הרצה: npm run test:node
 */
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import AppReport from '../../models/AppReport.js'
import { startMongo } from '../corrections/testing/mongo.js'
import { listDevhubTriageQueue, triageBucket, toTriageRow } from './triageQueue.js'
import { relocateIssue } from '../app-reports/transfer.js'

let db
before(async () => { db = await startMongo() })
after(async () => { if (!db.skip) await db.stop() })
beforeEach(async () => { if (!db.skip) await db.reset() })

const NOW = new Date('2026-11-29T10:00:00Z')
const EMAIL = 'reporter-secret@example.com'
let seq = 0
const report = (o = {}) => ({
  reportId: `r-${++seq}`, type: 'bug', trigger: 'manual', title: `דיווח ${seq}`, contentHash: `h${seq}`,
  reporterEmail: EMAIL, replyToken: `tok-${seq}`, appVersion: '0.9.99', platform: 'windows',
  contactLog: [{ direction: 'in', fromEmail: EMAIL, message: 'פרטים אישיים', sentAt: NOW }],
  ...o,
})

test('triageBucket: עוכב, ממתין לתשובה, בבדיקה, שגיאת פתיחה, ממתין לפתיחה', () => {
  assert.equal(triageBucket({ triage: { state: 'held' } }, NOW), 'held')
  assert.equal(triageBucket({ triage: { state: 'pending', awaitingReply: true } }, NOW), 'awaiting-reply')
  assert.equal(triageBucket({ triage: { state: 'pending', deadline: new Date(NOW.getTime() + 60_000) } }, NOW), 'auto-triage')
  assert.equal(triageBucket({ triage: { state: 'pending', deadline: new Date(NOW.getTime() - 60_000) } }, NOW), 'pending-publish')
  assert.equal(triageBucket({ issueError: 'GitHub 502' }, NOW), 'publish-error')
  assert.equal(triageBucket({}, NOW), 'pending-publish')
})

test('toTriageRow: רשימה סגורה של שדות — גם כשהמסמך מכיל מייל והתכתבות', () => {
  const row = toTriageRow({ ...report(), _id: 'x', createdAt: NOW }, NOW)
  assert.deepEqual(Object.keys(row).sort(), ['adminUrl', 'appVersion', 'bucket', 'createdAt', 'hasError', 'linkedIssue', 'linkedIssueRepo', 'linkedIssueUrl', 'platform', 'product', 'reportId', 'title', 'trigger', 'triageRuns', 'type'].sort())
  assert.ok(!JSON.stringify(row).includes(EMAIL))
  assert.equal(row.adminUrl, `/library/admin/app-reports/${row.reportId}`)
})

test('listDevhubTriageQueue: רק דיווחים שלא נפתחו או שעוכבו, מהחדש לישן, בלי פרטי קשר', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create([
    report({ title: 'ממתין', issuePending: true, createdAt: new Date('2026-11-27T00:00:00Z') }),
    report({ title: 'נכשל', issuePending: true, issueError: 'GitHub 502', createdAt: new Date('2026-11-28T00:00:00Z') }),
    report({ title: 'עוכב', issuePending: false, issueNumber: 55, triage: { state: 'held', linkedIssue: 55 }, createdAt: new Date('2026-11-26T00:00:00Z') }),
    report({ title: 'נפתח', issuePending: false, issueNumber: 10, issueState: 'open', createdAt: new Date('2026-11-29T00:00:00Z') }),
  ])
  const { rows, total } = await listDevhubTriageQueue({ now: NOW })
  assert.equal(total, 3)
  assert.deepEqual(rows.map((r) => [r.title, r.bucket]), [['נכשל', 'publish-error'], ['ממתין', 'pending-publish'], ['עוכב', 'held']])
  const json = JSON.stringify(rows)
  assert.ok(!json.includes(EMAIL), 'אין מייל')
  assert.ok(!json.includes('פרטים אישיים'), 'אין התכתבות')
  assert.ok(!json.includes('tok-'), 'אין replyToken')
})

const heldLinked = (o = {}) => report({ issuePending: false, issueNumber: 55, issueUrl: 'https://github.com/Otzaria/otzaria/issues/55', triage: { state: 'held', linkedIssue: 55 }, ...o })
const rowOf = async (reportId) => (await listDevhubTriageQueue({ now: NOW })).rows.find((r) => r.reportId === reportId)

test('מקושר ל-issue שלא הועבר: מספר וקישור בריפו של המוצר (כמו קודם, עם הריפו מפורש)', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create([heldLinked({ reportId: 'plain' }), report({ reportId: 'open-pending', issuePending: true })])
  const row = await rowOf('plain')
  assert.deepEqual([row.linkedIssue, row.linkedIssueRepo, row.linkedIssueUrl], [55, 'Otzaria/otzaria', 'https://github.com/Otzaria/otzaria/issues/55'])
  const none = await rowOf('open-pending')
  assert.deepEqual([none.linkedIssue, none.linkedIssueRepo, none.linkedIssueUrl], [null, null, null])
})

test('ה-issue המקושר הועבר A→B: השורה מצביעה על B#n (המספר והריפו החדשים)', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create(heldLinked({ reportId: 'moved' }))
  await relocateIssue({ repo: 'Otzaria/otzaria', number: 55 }, { repo: 'Otzaria/otzaria-library', number: 8 }, { source: 'test' })
  const row = await rowOf('moved')
  assert.deepEqual([row.linkedIssue, row.linkedIssueRepo, row.linkedIssueUrl], [8, 'Otzaria/otzaria-library', 'https://github.com/Otzaria/otzaria-library/issues/8'])
  assert.equal(row.bucket, 'held')
})

test('A→B→C: הקישור למיקום האחרון', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create(heldLinked({ reportId: 'chain' }))
  await relocateIssue({ repo: 'Otzaria/otzaria', number: 55 }, { repo: 'Otzaria/otzaria-library', number: 8 }, { source: 'test' })
  await relocateIssue({ repo: 'Otzaria/otzaria-library', number: 8 }, { repo: 'Otzaria/Otzaria_Website', number: 3 }, { source: 'test' })
  const row = await rowOf('chain')
  assert.deepEqual([row.linkedIssue, row.linkedIssueRepo, row.linkedIssueUrl], [3, 'Otzaria/Otzaria_Website', 'https://github.com/Otzaria/Otzaria_Website/issues/3'])
})

test('אותו מספר מקושר בשני ריפואים: שני קישורים שונים', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create([heldLinked({ reportId: 'here', issueNumber: 8, issueUrl: 'https://github.com/Otzaria/otzaria/issues/8', triage: { state: 'held', linkedIssue: 8 } }), heldLinked({ reportId: 'there' })])
  await relocateIssue({ repo: 'Otzaria/otzaria', number: 55 }, { repo: 'Otzaria/otzaria-library', number: 8 }, { source: 'test' })
  const here = await rowOf('here')
  const there = await rowOf('there')
  assert.equal(here.linkedIssue, there.linkedIssue)
  assert.equal(here.linkedIssueUrl, 'https://github.com/Otzaria/otzaria/issues/8')
  assert.equal(there.linkedIssueUrl, 'https://github.com/Otzaria/otzaria-library/issues/8')
})

test('בדיקה חוזרת אחרי העברה: הקישור הקודם שומר את הריפו גם כשהמיקום החי אופס', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create(report({ reportId: 'retriaged', issuePending: true, issueNumber: null,
    locationHistory: [{ product: 'otzaria', repo: 'Otzaria/otzaria', issueNumber: 55, movedAt: NOW }],
    triage: { state: 'pending', linkedIssue: 8, linkedIssueRepo: 'Otzaria/otzaria-library' } }))
  const row = await rowOf('retriaged')
  assert.deepEqual([row.linkedIssue, row.linkedIssueRepo, row.linkedIssueUrl], [8, 'Otzaria/otzaria-library', 'https://github.com/Otzaria/otzaria-library/issues/8'])
})

test('קישור מפורש גובר על שוויון מקרי של מספרים בשני ריפואים', () => {
  const row = toTriageRow(report({ issueNumber: 8, triage: { state: 'timeout', linkedIssue: 8, linkedIssueRepo: 'Otzaria/otzaria-library' } }))
  assert.equal(row.linkedIssueUrl, 'https://github.com/Otzaria/otzaria-library/issues/8')
})

test('קישור ישן אחרי העברה בלי ריפו אינו מנחש את מוצר המקור', () => {
  const row = toTriageRow(report({ issuePending: true, issueNumber: null,
    locationHistory: [{ product: 'otzaria', repo: 'Otzaria/otzaria', issueNumber: 55, movedAt: NOW }],
    triage: { state: 'pending', linkedIssue: 8 } }))
  assert.deepEqual([row.linkedIssue, row.linkedIssueRepo, row.linkedIssueUrl], [8, null, null])
})

test('viewer repository scope filters private current and historical links before computing count', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create([report({ reportId: 'visible', issuePending: true }),
    heldLinked({ reportId: 'moved-private', issueRepo: 'Otzaria/private-repo' }),
    report({ reportId: 'linked-private', issuePending: true, triage: { state: 'pending', linkedIssue: 8, linkedIssueRepo: 'Otzaria/private-repo' } })])
  const result = await listDevhubTriageQueue({ allowedRepos: ['Otzaria/otzaria'] })
  assert.equal(result.total, 1)
  assert.deepEqual(result.rows.map((r) => r.reportId), ['visible'])
})
