/**
 * "לוגים ואבחון" באזור המפתחים (logsQueue.js), מול MongoDB אמיתי (mongodb-memory-server).
 * העיקר: רק דיווחים עם קבצים, קישור למסך הדיווח הקיים, ושאף פרט קשר או מזהה קובץ לא יוצא. הרצה: npm run test:node
 */
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import AppReport from '../../models/AppReport.js'
import { startMongo } from '../corrections/testing/mongo.js'
import { listDevhubLogReports, toLogRow } from './logsQueue.js'
import { relocateIssue } from '../app-reports/transfer.js'

let db
before(async () => { db = await startMongo() })
after(async () => { if (!db.skip) await db.stop() })
beforeEach(async () => { if (!db.skip) await db.reset() })

const NOW = new Date('2026-11-29T10:00:00Z')
const EMAIL = 'reporter-secret@example.com'
const GRID = new mongoose.Types.ObjectId()
let seq = 0
const report = (o = {}) => ({
  reportId: `l-${++seq}`, type: 'crash', trigger: 'manual', title: `דיווח ${seq}`, contentHash: `h${seq}`,
  reporterEmail: EMAIL, replyToken: `tok-${seq}`, appVersion: '0.9.99', platform: 'windows',
  contactLog: [{ direction: 'in', fromEmail: EMAIL, message: 'פרטים אישיים', sentAt: NOW }],
  ...o,
})

test('toLogRow: רשימה סגורה של שדות; מהקבצים רק סוג וגודל', () => {
  const row = toLogRow({ ...report({ fileIds: { diagnostics: { gridfsId: GRID, size: 12 }, errors: null, minidump: { gridfsId: GRID, size: 99, fileName: 'C:\\Users\\name\\x.dmp' } } }), _id: 'x', createdAt: NOW })
  assert.deepEqual(Object.keys(row).sort(), ['adminUrl', 'appVersion', 'createdAt', 'files', 'issueNumber', 'issueRepo', 'issueUrl', 'platform', 'product', 'reportId', 'title', 'type'].sort())
  assert.deepEqual(row.files, [{ kind: 'diagnostics', size: 12 }, { kind: 'minidump', size: 99 }])
  const json = JSON.stringify(row)
  for (const secret of [EMAIL, 'tok-', String(GRID), 'name\\\\x.dmp']) assert.ok(!json.includes(secret), secret)
  assert.equal(row.adminUrl, `/library/admin/app-reports/${row.reportId}`)
})

test('listDevhubLogReports: רק דיווחים עם קבצים, מהחדש לישן, בלי פרטי קשר', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create([
    report({ title: 'עם אבחון', fileIds: { diagnostics: { gridfsId: GRID, size: 5 } }, createdAt: new Date('2026-11-27T00:00:00Z') }),
    report({ title: 'עם קריסה', fileIds: { minidump: { gridfsId: GRID, size: 7, fileName: 'a.dmp' } }, createdAt: new Date('2026-11-28T00:00:00Z') }),
    report({ title: 'בלי קבצים', createdAt: new Date('2026-11-29T00:00:00Z') }),
  ])
  const { rows, total } = await listDevhubLogReports()
  assert.equal(total, 2)
  assert.deepEqual(rows.map((r) => r.title), ['עם קריסה', 'עם אבחון'])
  const json = JSON.stringify(rows)
  assert.ok(!json.includes(EMAIL), 'אין מייל')
  assert.ok(!json.includes('פרטים אישיים'), 'אין התכתבות')
  assert.ok(!json.includes('tok-'), 'אין replyToken')
  assert.ok(!json.includes(String(GRID)), 'אין מזהה קובץ')
})

const withFiles = (o = {}) => report({ fileIds: { diagnostics: { gridfsId: GRID, size: 5 } }, ...o })
const rowOf = async (reportId) => (await listDevhubLogReports()).rows.find((r) => r.reportId === reportId)

test('דיווח שלא הועבר: issueRepo וקישור לריפו של המוצר (כמו קודם, עם הריפו מפורש)', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create([withFiles({ reportId: 'plain', issueNumber: 5, issueUrl: 'https://github.com/Otzaria/otzaria/issues/5' }), withFiles({ reportId: 'nonumber' })])
  const row = await rowOf('plain')
  assert.equal(row.issueNumber, 5)
  assert.equal(row.issueRepo, 'Otzaria/otzaria')
  assert.equal(row.issueUrl, 'https://github.com/Otzaria/otzaria/issues/5')
  const none = await rowOf('nonumber')
  assert.deepEqual([none.issueNumber, none.issueRepo, none.issueUrl], [null, null, null])
})

test('הועבר A→B (ריפו שאינו של מוצר): השורה מצביעה על B#n החדש', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create(withFiles({ reportId: 'moved', issueNumber: 5, issueUrl: 'https://github.com/Otzaria/otzaria/issues/5' }))
  await relocateIssue({ repo: 'Otzaria/otzaria', number: 5 }, { repo: 'Otzaria/otzaria-library', number: 77 }, { source: 'test' })
  const row = await rowOf('moved')
  assert.deepEqual([row.issueRepo, row.issueNumber, row.issueUrl], ['Otzaria/otzaria-library', 77, 'https://github.com/Otzaria/otzaria-library/issues/77'])
})

test('הועבר לריפו של מוצר אחר: הקישור לריפו של אותו מוצר', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create(withFiles({ reportId: 'prod', issueNumber: 5, issueUrl: 'https://github.com/Otzaria/otzaria/issues/5' }))
  await relocateIssue({ repo: 'Otzaria/otzaria', number: 5 }, { repo: 'Otzaria/Otzaria_Offline_update', number: 2 }, { source: 'test' })
  const row = await rowOf('prod')
  assert.deepEqual([row.product, row.issueRepo, row.issueNumber], ['offline-update', 'Otzaria/Otzaria_Offline_update', 2])
})

test('A→B→C: הקישור למיקום האחרון בלבד', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create(withFiles({ reportId: 'chain', issueNumber: 5, issueUrl: 'https://github.com/Otzaria/otzaria/issues/5' }))
  await relocateIssue({ repo: 'Otzaria/otzaria', number: 5 }, { repo: 'Otzaria/otzaria-library', number: 77 }, { source: 'test' })
  await relocateIssue({ repo: 'Otzaria/otzaria-library', number: 77 }, { repo: 'Otzaria/Otzaria_Website', number: 4 }, { source: 'test' })
  const row = await rowOf('chain')
  assert.deepEqual([row.issueRepo, row.issueNumber, row.issueUrl], ['Otzaria/Otzaria_Website', 4, 'https://github.com/Otzaria/Otzaria_Website/issues/4'])
})

test('אותו מספר issue בשני ריפואים: שתי שורות, שני קישורים שונים', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create([
    withFiles({ reportId: 'in-app', issueNumber: 5, issueUrl: 'https://github.com/Otzaria/otzaria/issues/5' }),
    withFiles({ reportId: 'in-lib', issueNumber: 6, issueUrl: 'https://github.com/Otzaria/otzaria/issues/6' }),
  ])
  await relocateIssue({ repo: 'Otzaria/otzaria', number: 6 }, { repo: 'Otzaria/otzaria-library', number: 5 }, { source: 'test' })
  const a = await rowOf('in-app')
  const b = await rowOf('in-lib')
  assert.equal(a.issueNumber, b.issueNumber)
  assert.equal(a.issueUrl, 'https://github.com/Otzaria/otzaria/issues/5')
  assert.equal(b.issueUrl, 'https://github.com/Otzaria/otzaria-library/issues/5')
  assert.notEqual(a.issueRepo, b.issueRepo)
})

test('viewer repository scope filters moved report records and totals before query limit', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create([withFiles({ reportId: 'visible', issueNumber: 5 }), withFiles({ reportId: 'hidden', issueNumber: 6, issueRepo: 'Otzaria/private-repo' })])
  const result = await listDevhubLogReports({ allowedRepos: ['Otzaria/otzaria'] })
  assert.equal(result.total, 1)
  assert.deepEqual(result.rows.map((r) => r.reportId), ['visible'])
})
