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
  assert.deepEqual(Object.keys(row).sort(), ['adminUrl', 'appVersion', 'createdAt', 'files', 'issueNumber', 'platform', 'product', 'reportId', 'title', 'type'].sort())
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
