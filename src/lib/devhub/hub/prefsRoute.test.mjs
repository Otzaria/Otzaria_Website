/**
 * GET/PUT /api/developers/hub/prefs (prefsRoute.js): העדפות אישיות בחשבון, לפי session בלבד, עם rev ו-409 בהתנגשות.
 * כפיל זיכרון ו-MongoDB אמיתי (mongodb-memory-server; בלי הבינארי — skip עם הסיבה). הרצה: npm run test:node
 */
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import { startMongo } from '../../corrections/testing/mongo.js'
import { createMemoryStore, createMongoStore } from '../automation/store.js'
import { handleHubPrefs, PREFS_NS } from './prefsRoute.js'
import { defaultPrefs, parsePrefs } from './views.js'

const ORIGIN = { origin: 'https://otzaria.org', 'sec-fetch-site': 'same-origin' }
const env = { DEVELOPER_HUB_ENABLED: '1', NEXTAUTH_URL: 'https://otzaria.org' }
const request = (method, headers = ORIGIN) => new Request('https://otzaria.org/api/developers/hub/prefs', { method, headers })
const deps = (over = {}) => ({ env, getSession: async () => ('session' in over ? over.session : { user: { id: 'u1' } }), store: over.store ?? createMemoryStore(), rateLimit: over.rateLimit })
const get = (d) => handleHubPrefs({ request: request('GET'), body: null }, d)
const put = (body, d, headers) => handleHubPrefs({ request: request('PUT', headers), body }, d)

test('שערים: מתג האזור כבוי 404; בלי session 401; PUT מאתר אחר 403', async () => {
  assert.equal((await get({ ...deps(), env: {} })).status, 404)
  assert.equal((await get(deps({ session: null }))).status, 401)
  assert.equal((await put({ prefs: {}, rev: 0 }, deps({ session: null }))).status, 401)
  const cross = await put({ prefs: {}, rev: 0 }, deps(), { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' })
  assert.equal(cross.status, 403)
  for (const res of [await get(deps()), cross]) assert.equal(res.headers['cache-control'], 'private, no-store')
})

test('GET בלי רשומה: ברירת מחדל ו-rev 0', async () => {
  const res = await get(deps())
  assert.equal(res.status, 200)
  assert.deepEqual(res.body, { ok: true, prefs: defaultPrefs(), rev: 0 })
})

test('PUT ראשון (rev 0) נשמר; GET מחזיר אותו עם rev 1; PUT עם ה-rev הנוכחי מעלה ל-2', async () => {
  const d = deps()
  const first = await put({ prefs: { density: 'expanded', favorites: ['otzaria'], home: 'issues' }, rev: 0 }, d)
  assert.equal(first.status, 200)
  assert.equal(first.body.rev, 1)
  const read = await get(d)
  assert.deepEqual([read.body.prefs.density, read.body.prefs.favorites, read.body.prefs.home, read.body.rev], ['expanded', ['otzaria'], 'issues', 1])
  const second = await put({ prefs: { ...read.body.prefs, density: 'dense' }, rev: 1 }, d)
  assert.deepEqual([second.status, second.body.rev, second.body.prefs.density], [200, 2, 'dense'])
})

test('התנגשות: rev ישן — 409 עם המצב הנוכחי, ושום דבר לא נדרס', async () => {
  const d = deps()
  await put({ prefs: { density: 'expanded' }, rev: 0 }, d)
  await put({ prefs: { density: 'dense', favorites: ['a'] }, rev: 1 }, d) // rev 2
  const stale = await put({ prefs: { density: 'expanded', favorites: ['zzz'] }, rev: 1 }, d)
  assert.equal(stale.status, 409)
  assert.equal(stale.body.error, 'conflict')
  assert.deepEqual([stale.body.rev, stale.body.prefs.favorites], [2, ['a']])
  assert.deepEqual((await get(d)).body.prefs.favorites, ['a'])
  const dupFirst = await put({ prefs: {}, rev: 0 }, d)
  assert.equal(dupFirst.status, 409, 'rev 0 כשכבר קיימת רשומה')
})

test('כתיבות מקבילות עם אותו rev: רק אחת מצליחה', async () => {
  const d = deps()
  const results = await Promise.all(Array.from({ length: 6 }, (_, i) => put({ prefs: { favorites: [`r${i}`] }, rev: 0 }, d)))
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409, 409, 409, 409])
})

test('הרשומה נקבעת לפי ה-session בלבד: משתמש אחר לא רואה ולא דורס; גוף הבקשה לא יכול לציין משתמש', async () => {
  const store = createMemoryStore()
  await put({ prefs: { favorites: ['mine-only'] }, rev: 0, userId: 'u2', key: 'u-u2' }, deps({ store }))
  const other = await get(deps({ store, session: { user: { id: 'u2' } } }))
  assert.deepEqual(other.body, { ok: true, prefs: defaultPrefs(), rev: 0 })
  assert.deepEqual((await get(deps({ store }))).body.prefs.favorites, ['mine-only'])
})

test('קלט: prefs חייב להיות אובייקט ו-rev מספר שלם לא שלילי — אחרת 400; שדות זרים נזרקים; מקסימום גודל', async () => {
  const d = deps()
  for (const body of [null, {}, { prefs: 'x', rev: 0 }, { prefs: [], rev: 0 }, { prefs: {}, rev: -1 }, { prefs: {}, rev: 1.5 }, { prefs: {}, rev: '0' }, { prefs: {} }]) {
    assert.equal((await put(body, d)).status, 400, JSON.stringify(body))
  }
  const dirty = await put({ prefs: { evil: '<script>', favorites: ['ok', '../x'], density: 'huge' }, rev: 0 }, d)
  assert.equal(dirty.status, 200)
  assert.deepEqual(dirty.body.prefs, parsePrefs({ favorites: ['ok'] }))
  assert.equal((await put({ prefs: { views: { issues: Array.from({ length: 5000 }, (_, i) => ({ id: `v${i}`, name: 'x'.repeat(60), state: {} })) } }, rev: 1 }, d)).status, 200, 'גדול מדי מנורמל לגבולות, לא נכשל')
})

test('מגבלת קצב: 429 לפני כל כתיבה', async () => {
  const store = createMemoryStore()
  const res = await put({ prefs: {}, rev: 0 }, deps({ store, rateLimit: async () => ({ ok: false, retryAfter: 9 }) }))
  assert.equal(res.status, 429)
  assert.equal(res.headers['retry-after'], '9')
  assert.equal(await store.get(PREFS_NS, 'u-u1'), null)
})

test('כשל אחסון: 503 בלי פרטים', async () => {
  const broken = { get: async () => { throw new Error('db down: secret-connection-string') } }
  const res = await get(deps({ store: broken }))
  assert.equal(res.status, 503)
  assert.doesNotMatch(JSON.stringify(res.body), /secret/)
})

let db
let collection
before(async () => { db = await startMongo(); if (!db.skip) collection = mongoose.connection.collection('devhub_automation') })
after(async () => { if (!db.skip) await db.stop() })
beforeEach(async () => { if (!db.skip) await collection.deleteMany({}) })

test('MongoDB אמיתי: שני "תהליכים" על אותה רשומה — rev/409 אטומיים, והעדפות שורדות הפעלה מחדש', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const a = deps({ store: createMongoStore({ getCollection: async () => collection }) })
  const b = deps({ store: createMongoStore({ getCollection: async () => collection }) })
  const results = await Promise.all([put({ prefs: { favorites: ['a'] }, rev: 0 }, a), put({ prefs: { favorites: ['b'] }, rev: 0 }, b)])
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409])
  const winner = results.find((r) => r.status === 200)
  const loser = results.find((r) => r.status === 409)
  assert.deepEqual(loser.body.prefs.favorites, winner.body.prefs.favorites)
  const restarted = deps({ store: createMongoStore({ getCollection: async () => collection }) })
  assert.deepEqual((await get(restarted)).body.prefs.favorites, winner.body.prefs.favorites)
  const doc = await collection.findOne({ ns: PREFS_NS })
  assert.equal(doc.key, 'u-u1')
  assert.equal(doc.expiresAt ?? null, null, 'העדפות אינן פגות')
})
