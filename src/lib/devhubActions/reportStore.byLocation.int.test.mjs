/**
 * reportStore.byLocation — איתור דיווח לפי המיקום הנוכחי של ה-issue (לשער ההעברה הקשיח ולתצוגה המקדימה), עם MongoDB אמיתי בזיכרון.
 * מחזיר רק את מזהה הדיווח וההיסטוריה (מאגר, מספר, מועד) — בלי שום פרט של המדווח.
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
const store = () => createReportStore({ connect: async () => {} })
const raw = (doc) => AppReport.collection.insertOne({ reporterEmail: 'private@example.com', ...doc })

test('byLocation: issue בריפו של המוצר, בלי פרטי המדווח', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await raw({ reportId: 'rep-1', product: 'otzaria', issueNumber: 12, issueRepo: null })
  const found = await store().byLocation('otzaria', 12)
  assert.deepEqual(found, { reportId: 'rep-1', history: [] })
  assert.ok(!JSON.stringify(found).includes('private@example.com'))
})

test('byLocation: מוצר בלי השדה (דיווח ישן) נחשב אוצריא; מספר או ריפו אחרים — null', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await raw({ reportId: 'rep-old', issueNumber: 7, issueRepo: null })
  assert.equal((await store().byLocation('otzaria', 7)).reportId, 'rep-old')
  assert.equal(await store().byLocation('otzaria', 8), null)
  assert.equal(await store().byLocation('otzaria-library', 7), null)
})

test('byLocation: issue שהועבר לריפו שאינו של מוצר — לפי issueRepo, וההיסטוריה במבנה של התצוגה המקדימה', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const movedAt = new Date('2026-12-01T10:00:00Z')
  await raw({ reportId: 'rep-2', product: 'otzaria', issueNumber: 3, issueRepo: 'Otzaria/otzaria-library', locationHistory: [{ product: 'otzaria', repo: 'Otzaria/otzaria', issueNumber: 12, movedAt }] })
  const found = await store().byLocation('otzaria-library', 3)
  assert.equal(found.reportId, 'rep-2')
  assert.deepEqual(found.history, [{ repo: 'otzaria', number: 12, movedAt: movedAt.toISOString() }])
  assert.equal(await store().byLocation('otzaria', 12), null, 'המיקום הישן כבר אינו המיקום הנוכחי')
})
