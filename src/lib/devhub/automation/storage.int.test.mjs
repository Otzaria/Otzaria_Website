/**
 * מימוש ה-Mongo של ממשק האחסון מול MongoDB אמיתי (mongodb-memory-server): הוספה אטומית בין "תהליכים" נפרדים (שני
 * מופעי store על אותו collection), החלפה מותנית בגרסה, פקיעה, idempotency שורד "הפעלה מחדש", תיוג מקור ומתג כיבוי.
 * אם הבינארי אינו זמין — skip עם הסיבה. הרצה: node --test src/lib/devhub/automation/storage.int.test.mjs
 */
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import { startMongo } from '../../corrections/testing/mongo.js'
import { createMongoStore } from './store.js'
import { createIdempotentRunner } from './idempotent.js'
import { classifyEvent, isKilled, recordOwnWrite, setKillSwitch } from './loopGuard.js'

let db
let collection
before(async () => { db = await startMongo(); if (!db.skip) collection = mongoose.connection.collection('devhub_automation') })
after(async () => { if (!db.skip) await db.stop() })
beforeEach(async () => { if (!db.skip) await collection.deleteMany({}) })
const store = (extra = {}) => createMongoStore({ getCollection: async () => collection, ...extra })

test('mongo: שני מופעים — רק אחד מכניס; החלפה מותנית בגרסה; list ממוין; פקיעה מטופלת גם לפני ה-TTL של Mongo', async (t) => {
  if (db.skip) return t.skip(db.skip)
  let now = Date.now()
  const a = store({ now: () => now }), b = store({ now: () => now })
  const [r1, r2] = await Promise.all([a.insertIfAbsent('claims', 'k', { by: 'a' }), b.insertIfAbsent('claims', 'k', { by: 'b' })])
  assert.deepEqual([r1.inserted, r2.inserted].sort(), [false, true])
  assert.equal((await a.replaceIfVersion('claims', 'k', 1, { v: 2 })).ok, true)
  const stale = await b.replaceIfVersion('claims', 'k', 1, { v: 3 })
  assert.equal(stale.ok, false)
  assert.equal(stale.record.version, 2)
  for (let i = 0; i < 3; i += 1) await a.append('audit', { i })
  assert.deepEqual((await b.list('audit')).map((r) => r.value.i), [2, 1, 0])
  await a.insertIfAbsent('claims', 'ttl', { x: 1 }, { ttlMs: 1000 })
  now += 1001
  assert.equal(await b.get('claims', 'ttl'), null)
  assert.equal((await b.insertIfAbsent('claims', 'ttl', { x: 2 })).inserted, true)
  assert.equal(await a.remove('claims', 'ttl'), true)
})

test('mongo: idempotency בין תהליכים ואחרי הפעלה מחדש; pending שננטש וכישלון לא-ודאי לא פגים; רק hash נשמר', async (t) => {
  if (db.skip) return t.skip(db.skip)
  let now = Date.now(), calls = 0, release
  const gate = new Promise((r) => { release = r })
  const run = (extra) => createIdempotentRunner({ store: store({ now: () => now }), ttlMs: 1000, ...extra })
  const first = run().run('user:secret-key', { a: 1 }, async () => { calls += 1; await gate; return { ok: true } })
  await new Promise((r) => setTimeout(r, 50))
  assert.equal((await run().run('user:secret-key', { a: 1 }, async () => ({}))).state, 'in_progress')
  release()
  assert.equal((await first).state, 'executed')
  const replay = await run().run('user:secret-key', { a: 1 }, async () => { calls += 1; return {} })
  assert.equal(replay.state, 'replayed')
  assert.equal((await run().run('user:secret-key', { a: 2 }, async () => ({}))).state, 'conflict')
  assert.equal(calls, 1)
  assert.ok(!JSON.stringify(await collection.find({}).toArray()).includes('secret-key'))
  assert.equal((await run().run('boom', 'x', async () => { throw new Error('private token') })).state, 'unknown')
  now += 7 * 24 * 3600_000
  assert.equal((await run().run('boom', 'x', async () => ({}))).state, 'unknown')
  assert.ok(!JSON.stringify(await collection.find({}).toArray()).includes('private token'))
})

test('mongo: תיוג מקור ומתג כיבוי משותפים בין מופעים', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const a = store(), b = store()
  await recordOwnWrite(a, { nodeId: 'I_1', field: 'projectStatus', value: 'בעבודה' })
  assert.equal((await classifyEvent(b, { nodeId: 'I_1', field: 'projectStatus', value: 'בעבודה' })).origin, 'automation')
  assert.equal((await classifyEvent(b, { nodeId: 'I_1', field: 'projectStatus', value: 'אחר' })).origin, 'external')
  await recordOwnWrite(a, { nodeId: 'I_1', field: 'projectStatus', value: 'בסקירה' })
  assert.equal((await classifyEvent(b, { nodeId: 'I_1', field: 'projectStatus', value: 'בסקירה' })).origin, 'automation', 'upsert מחליף את הרשומה')
  await setKillSwitch(a, { on: true, actor: 'admin' })
  assert.equal((await isKilled({ env: {}, store: b })).reason, 'store')
  await setKillSwitch(b, { on: false, actor: 'admin' })
  assert.equal((await isKilled({ env: {}, store: a })).killed, false)
})
