// הרכבת השירות כפי שהאתר מרכיב אותו (composeIngestService) מול mongod אמיתי: webhook חתום ← תיבה ← עיבוד, וההרכבות לפי מצב.
import test from 'node:test'
import assert from 'node:assert/strict'
import { composeIngestService } from './serverDeps.js'
import { runIngestTask, TASKS } from './runner.js'
import { computeSignature } from './signature.js'
import { startRealMongo } from './testing/realMongo.js'

const SECRET = 'webhook-secret-for-tests-1234567890'
const KEY = '-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----'
const baseEnv = { OTZ_INGEST_WEBHOOK_SECRET: SECRET }
const appEnv = { ...baseEnv, OTZ_INGEST_APP_ID: '123', OTZ_INGEST_INSTALLATION_ID: '456', OTZ_INGEST_APP_PRIVATE_KEY: KEY }

const repo = { node_id: 'R_kgDOabc123', id: 1, name: 'demo', full_name: 'Otzaria/demo', private: false, fork: false, archived: false, owner: { login: 'Otzaria' } }
const issuePayload = (updatedAt = '2026-12-21T10:00:00Z') => ({
  action: 'opened', repository: repo, sender: { login: 'someone', type: 'User' },
  issue: { node_id: 'I_kwDOabc123', number: 7, state: 'open', title: 'x', html_url: 'https://github.com/Otzaria/demo/issues/7', user: { login: 'someone', type: 'User' }, labels: [], created_at: updatedAt, updated_at: updatedAt },
})
const deliver = (service, payload, { id = 'abcd1234-aaaa', event = 'issues', secret = SECRET } = {}) => {
  const rawBody = Buffer.from(JSON.stringify(payload))
  return service.receiveWebhook({ headers: { 'x-github-event': event, 'x-github-delivery': id, 'x-hub-signature-256': computeSignature(secret, rawBody) }, rawBody })
}

test('הרכבה לפי מצב: בלי App אין GitHub; עם App וקריאה בלבד אין writer; כתיבה מותרת בונה writer ו-registry', () => {
  const db = { collection: () => ({}) }
  assert.deepEqual(['hasGithub', 'canWrite'].map((k) => composeIngestService({ env: baseEnv, db })[k]), [false, false])
  assert.deepEqual(['hasGithub', 'canWrite'].map((k) => composeIngestService({ env: appEnv, db })[k]), [true, false])
  assert.deepEqual(['hasGithub', 'canWrite'].map((k) => composeIngestService({ env: { ...appEnv, OTZ_INGEST_ENABLED: 'true' }, db })[k]), [true, false], 'enabled alone is still dry-run')
  assert.deepEqual(['hasGithub', 'canWrite'].map((k) => composeIngestService({ env: { ...appEnv, OTZ_INGEST_ENABLED: 'true', OTZ_INGEST_DRY_RUN: 'false' }, db })[k]), [true, true])
  assert.throws(() => composeIngestService({ env: {}, db }), /OTZ_INGEST_WEBHOOK_SECRET/)
  assert.throws(() => composeIngestService({ env: { ...baseEnv, OTZ_INGEST_APP_ID: '123' }, db }), /OTZ_INGEST_INSTALLATION_ID/, 'half-configured App fails loud')
})

test('runner: משימה לא מוכרת נדחית, וכל משימה מכוונת לשיטה הנכונה', async () => {
  const calls = []
  const svc = { processInbox: async () => { calls.push('inbox'); return {} }, drain: async () => { calls.push('drain'); return {} }, reconcile: async ({ mode }) => { calls.push(mode); return {} } }
  await assert.rejects(() => runIngestTask(svc, 'sweep-everything'), RangeError)
  for (const t of TASKS) await runIngestTask(svc, t)
  assert.deepEqual(calls, ['inbox', 'drain', 'inbox', 'drain', 'incremental', 'hourly', 'nightly'])
})

const real = await startRealMongo()
if (real) {
  test.after(() => real.stop())

  test('[mongo אמיתי] webhook חתום נקלט לתיבה, מעובד ב-dry-run בלי כתיבה, וכפילות/חתימה שגויה נדחות', async () => {
    const { service, store } = composeIngestService({ env: baseEnv, db: real.db('serverdeps1') })
    await store.ensureIndexes()
    assert.equal((await deliver(service, issuePayload(), { secret: 'wrong-secret-wrong-secret-xx' })).status, 401)
    assert.equal((await store.listInbox()).length, 0, 'rejected signature touches nothing')
    const ok = await deliver(service, issuePayload())
    assert.deepEqual([ok.status, ok.body.status], [202, 'accepted'])
    assert.equal((await deliver(service, issuePayload())).body.status, 'duplicate')
    assert.equal((await store.listInbox()).length, 1)
    const rep = await runIngestTask(service, 'tick')
    assert.equal(rep.inbox.processed, 1, JSON.stringify(rep))
    assert.equal(rep.drain.stoppedBy, 'no_writer')
    assert.equal((await store.listInbox()).length, 0)
    assert.equal((await store.countOps('pending')), 0, 'dry-run plans only, enqueues nothing')
    const h = await service.health()
    assert.equal(h.mode, 'dry-run')
    assert.equal(h.killed, false)
  })

  test('[mongo אמיתי] מתג kill באחסון עוצר קליטה ועיבוד, וחוזר ב-resume', async () => {
    const { service, store } = composeIngestService({ env: baseEnv, db: real.db('serverdeps2') })
    await service.setKill(true, 'test')
    assert.equal((await deliver(service, issuePayload())).body.status, 'disabled')
    assert.equal((await store.listInbox()).length, 0)
    assert.equal((await service.health()).killed, true)
    await service.setKill(false)
    assert.equal((await deliver(service, issuePayload(), { id: 'efgh5678-bbbb' })).body.status, 'accepted')
  })
}
