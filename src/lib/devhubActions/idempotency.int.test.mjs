import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import AppReport from '../../models/AppReport.js'
import { startMongo } from '../corrections/testing/mongo.js'
import { createMongoIdempotencyStore } from './idempotency.js'
import { createReportStore } from './reportStore.js'

let db
let collection
before(async () => { db = await startMongo(); if (!db.skip) collection = mongoose.connection.collection('devhub_action_requests') })
after(async () => { if (!db.skip) await db.stop() })
beforeEach(async () => { if (!db.skip) { await db.reset(); await collection.deleteMany({}) } })
const store = (extra = {}) => createMongoIdempotencyStore({ getCollection: async () => collection, ...extra })
const ok = () => ({ status: 200, body: { ok: true, result: 'done', done: ['updated'] } })

test('separate workers atomically claim one request, replay after restart, and reject changed payload', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const a = store(), b = store()
  let calls = 0, release, started
  const gate = new Promise((r) => { release = r })
  const ready = new Promise((r) => { started = r })
  const first = a.run('user:write:key-secret', 'private input', async () => { calls += 1; started(); await gate; return ok() })
  await ready
  assert.equal((await b.run('user:write:key-secret', 'private input', ok)).body.error, 'action_in_progress')
  release()
  assert.equal((await first).body.result, 'done')
  const replay = await store().run('user:write:key-secret', 'private input', () => { calls += 1; return ok() })
  assert.equal(replay.body.replay, true)
  assert.equal(calls, 1)
  assert.equal((await b.run('user:write:key-secret', 'changed input', ok)).body.error, 'idempotency_conflict')
  const json = JSON.stringify(await collection.findOne({}))
  assert.ok(!json.includes('key-secret') && !json.includes('private input'), 'only hashes of scoped keys and inputs persist')
})

test('completed responses expire; abandoned or uncertain claims never become permission to write again', async (t) => {
  if (db.skip) return t.skip(db.skip)
  let now = Date.now(), calls = 0
  const s = store({ now: () => now, ttlMs: 1000 })
  const run = () => s.run('completed', 'same', () => { calls += 1; return ok() })
  await run()
  now += 1001
  await run()
  assert.equal(calls, 2)
  let release, started
  const ready = new Promise((r) => { started = r })
  const pending = s.run('abandoned', 'same', () => { started(); return new Promise((r) => { release = r }) })
  await ready
  now += 24 * 60 * 60_000
  assert.equal((await store({ now: () => now }).run('abandoned', 'same', ok)).body.error, 'action_in_progress')
  release(ok()); await pending
  await s.run('unknown', 'same', () => { throw new Error('private token must not persist') })
  now += 24 * 60 * 60_000
  assert.equal((await s.run('unknown', 'same', ok)).body.error, 'execution_unknown')
  const failed = await collection.findOne({ 'response.body.error': 'execution_unknown' })
  assert.equal(failed.expiresAt, undefined)
  assert.ok(!JSON.stringify(failed).includes('private token'))
})

test('manual report link cannot overwrite a publisher lease and cancels stale automatic triage work', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const reports = createReportStore({ connect: async () => {} })
  await AppReport.create({ reportId: 'manual-link', type: 'bug', trigger: 'manual', title: 't', contentHash: 'h', issuePending: true,
    issueLeaseUntil: new Date(Date.now() + 60_000), triage: { state: 'pending', awaitingReply: true, questionsPending: true } })
  const args = { reportId: 'manual-link', issueNumber: 5, issueUrl: 'https://github.com/Otzaria/otzaria/issues/5' }
  assert.equal(await reports.link(args), false)
  assert.equal((await AppReport.findOne({ reportId: args.reportId }).lean()).issueNumber, null)
  await AppReport.updateOne({ reportId: args.reportId }, { $set: { issueLeaseUntil: null } })
  assert.equal(await reports.link(args), true)
  assert.equal(await reports.link({ ...args, issueNumber: 6 }), false)
  const report = await AppReport.findOne({ reportId: args.reportId }).lean()
  assert.equal(report.issueNumber, 5)
  assert.equal(report.issuePending, false)
  assert.equal(report.triage.state, 'held')
  assert.equal(report.triage.linkedIssue, 5)
  assert.equal(report.triage.awaitingReply, false)
  assert.equal(report.triage.questionsPending, false)
})

test('כשל חד-משמעי לפני כתיבה (5xx/429 בלי uncertain) משחרר את ה-claim; uncertain נשאר נעול', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const s = store()
  const definite = { status: 502, body: { ok: false, error: 'github_auth', uncertain: false } }
  assert.equal((await s.run('definite', 'same', () => definite)).body.error, 'github_auth')
  assert.equal(await collection.countDocuments({}), 0)
  assert.equal((await s.run('definite', 'same', ok)).body.result, 'done')
  await s.run('rate', 'same', () => ({ status: 429, body: { ok: false, error: 'github_rate-limit', uncertain: false } }))
  assert.equal(await collection.countDocuments({ _id: { $exists: true }, 'response.body.error': 'github_rate-limit' }), 0)
  await s.run('maybe', 'same', () => ({ status: 502, body: { ok: false, error: 'github_unavailable', uncertain: true } }))
  assert.equal((await s.run('maybe', 'same', ok)).body.replay, true)
  const locked = await collection.findOne({ 'response.body.uncertain': true })
  assert.equal(locked.expiresAt, undefined)
})
