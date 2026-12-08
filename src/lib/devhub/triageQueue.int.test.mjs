/**
 * תור הדיווחים מהתוכנה באזור המפתחים (triageQueue.js), מול MongoDB אמיתי (mongodb-memory-server).
 * העיקר: הסלים, ושאף פרט קשר של המדווח (מייל, התכתבות, replyToken) לא יוצא. הרצה: npm run test:node
 */
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import AppReport from '../../models/AppReport.js'
import { startMongo } from '../corrections/testing/mongo.js'
import { listDevhubTriageQueue, triageBucket, toTriageRow } from './triageQueue.js'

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
  assert.deepEqual(Object.keys(row).sort(), ['adminUrl', 'appVersion', 'bucket', 'createdAt', 'hasError', 'linkedIssue', 'platform', 'product', 'reportId', 'title', 'trigger', 'triageRuns', 'type'].sort())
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
