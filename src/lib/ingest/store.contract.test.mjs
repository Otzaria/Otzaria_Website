import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryStore } from './store.memory.js'
import { createMongoStore } from './store.mongo.js'
import { createFakeMongoDb } from './fakeMongo.js'

import { liveCfg } from './testFixtures.js'
import { startRealMongo } from './testing/realMongo.js'

const impls = { memory: () => createMemoryStore(), mongo: () => createMongoStore(createFakeMongoDb()) }
// אותה סוויטת חוזה מול mongod אמיתי (דרייבר אמיתי: אינדקסים, תנאי עדכון ו-findOneAndUpdate). בלי בינארי היא אינה מוגדרת.
const real = await startRealMongo()
if (real) {
  let n = 0
  impls['mongo-real'] = () => createMongoStore(real.db(`contract${n++}`))
  test.after(() => real.stop())
}
const T0 = 1_800_000_000_000
const op = (opKey, supersedeKey, fields = { status: { optionName: 'x' } }) => ({ opKey, supersedeKey, type: 'add_item', project: 'issues', content: { nodeId: 'I_kwDOabc' }, fields, reason: 't' })

for (const [name, make] of Object.entries(impls)) {
  test(`[${name}] reservations serialize concurrent workers and persist across retries`, async () => {
    const s = make(); const cfg = liveCfg()
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => s.reserveWrite(cfg, T0, `I_${i}`)))
    assert.equal(results.filter((r) => r.ok).length, 1)
    assert.equal((await s.reserveWrite(cfg, T0 + cfg.limits.spacingMs, 'I_next')).ok, true)
    assert.equal((await s.reserveWrite(cfg, T0 + cfg.limits.spacingMs, 'I_same_time')).ok, false)
  })

  test(`[${name}] merging a changed field retries it after a partial failure`, async () => {
    const s = make()
    await s.enqueueOp(op('partial', 'same'), T0)
    await s.claimOp(T0, 1000)
    await s.markOpStep('partial', 'add')
    await s.markOpStep('partial', 'field:status')
    await s.nackOp('partial', { now: T0, retryAt: T0 + 1000 })
    await s.enqueueOp(op('changed', 'same', { status: { optionName: 'new' } }), T0)
    const merged = await s.claimOp(T0 + 1001, 1000)
    assert.equal(merged.fields.status.optionName, 'new')
    assert.deepEqual(merged.stepsDone, ['add'])
  })

  test(`[${name}] a field reverting before drain restores the latest value`, async () => {
    const s = make()
    await s.enqueueOp(op('a', 'same', { status: { optionName: 'a' } }), T0)
    await s.enqueueOp(op('b', 'same', { status: { optionName: 'b' } }), T0)
    await s.enqueueOp(op('a', 'same', { status: { optionName: 'a' } }), T0)
    assert.equal((await s.claimOp(T0, 1000)).fields.status.optionName, 'a')
  })

  test(`[${name}] reverting a merged op already in progress queues the correction`, async () => {
    const s = make()
    await s.enqueueOp(op('a', 'same', { status: { optionName: 'a' } }), T0)
    await s.enqueueOp(op('b', 'same', { status: { optionName: 'b' } }), T0)
    const first = await s.claimOp(T0, 1000)
    await s.enqueueOp(op('a', 'same', { status: { optionName: 'a' } }), T0)
    await s.ackOp(first.opKey, T0)
    assert.equal((await s.claimOp(T0, 1000)).fields.status.optionName, 'a')
  })

  test(`[${name}] deliveries: new, duplicate, conflict (same id other body), retry after lease`, async () => {
    const s = make()
    assert.equal((await s.claimDelivery('d1', 'h1', T0, 1000)).status, 'new')
    assert.equal((await s.claimDelivery('d1', 'h1', T0 + 10, 1000)).status, 'duplicate')
    assert.equal((await s.claimDelivery('d1', 'OTHER', T0 + 10, 1000)).status, 'conflict')
    assert.equal((await s.claimDelivery('d1', 'h1', T0 + 5000, 1000)).status, 'retry', 'lease expired without completion')
    await s.markDelivery('d1', 'processed', T0 + 5001)
    assert.equal((await s.claimDelivery('d1', 'h1', T0 + 99999, 1000)).status, 'duplicate')
    assert.equal(await s.purgeDeliveries(T0 + 8 * 24 * 3600 * 1000), 1)
    assert.equal((await s.claimDelivery('d1', 'h1', T0 + 8 * 24 * 3600 * 1000, 1000)).status, 'new')
  })

  test(`[${name}] inbox: claim order, lease reclaim after restart, ack, dead`, async () => {
    const s = make()
    await s.inboxPut({ id: 'b', receivedAt: 2, event: 'issues' })
    await s.inboxPut({ id: 'a', receivedAt: 1, event: 'issues' })
    await s.inboxPut({ id: 'a', receivedAt: 1, event: 'issues' })
    const got = await s.inboxClaim(T0, 5, 1000)
    assert.deepEqual(got.map((e) => e.id), ['a', 'b'])
    assert.equal((await s.inboxClaim(T0 + 10, 5, 1000)).length, 0, 'in lease')
    const again = await s.inboxClaim(T0 + 2000, 5, 1000)
    assert.equal(again.length, 2, 'lease expired (process restart) -> reclaimed')
    assert.equal(again[0].attempts, 2)
    await s.inboxAck('a')
    await s.inboxFail('b', { now: T0, dead: true, error: 'x' })
    assert.deepEqual((await s.listInbox({ status: 'dead' })).map((e) => e.id), ['b'])
  })

  test(`[${name}] items: optimistic version, lookup by repo+number`, async () => {
    const s = make()
    const rec = { projectKey: 'issues', nodeId: 'I_1', repoNodeId: 'R_1', number: 5, phase: 'queued' }
    assert.equal(await s.putItem(rec, { expectV: 0 }), true)
    assert.equal(await s.putItem(rec, { expectV: 0 }), false, 'second insert loses')
    const cur = await s.getItem('issues', 'I_1')
    assert.equal(cur.v, 1)
    assert.equal(await s.putItem({ ...rec, phase: 'added' }, { expectV: 1 }), true)
    assert.equal(await s.putItem({ ...rec, phase: 'x' }, { expectV: 1 }), false, 'stale version rejected')
    assert.equal((await s.getItem('issues', 'I_1')).phase, 'added')
    assert.equal(await s.getItem('pullRequests', 'I_1'), null, 'ids of different projects never mix')
    assert.equal((await s.findItemsByRepoNumber('R_1', 5)).length, 1)
    assert.equal((await s.findItemsByRepoNumber('R_2', 5)).length, 0)
    assert.equal((await s.listItems('issues')).length, 1)
  })

  test(`[${name}] ops: dedupe, merge by supersedeKey, order, lease, backoff, dead letter, re-enqueue after done`, async () => {
    const s = make()
    assert.equal((await s.enqueueOp(op('k1', 's1'), T0)).status, 'enqueued')
    assert.equal((await s.enqueueOp(op('k1', 's1'), T0)).status, 'duplicate')
    assert.equal((await s.enqueueOp(op('k2', 's1', { source: { optionName: 'אדם' } }), T0)).status, 'merged')
    assert.equal((await s.enqueueOp(op('k3', 's3'), T0)).status, 'enqueued')
    const first = await s.claimOp(T0, 1000)
    assert.equal(first.opKey, 'k1')
    assert.deepEqual(Object.keys(first.fields).sort(), ['source', 'status'])
    await s.markOpStep('k1', 'add')
    await s.markOpStep('k1', 'add')
    assert.equal((await s.claimOp(T0 + 1, 1000)).opKey, 'k3')
    assert.equal(await s.claimOp(T0 + 2, 1000), null)
    const re = await s.claimOp(T0 + 5000, 1000)
    assert.equal(re.opKey, 'k1', 'in_progress with expired lease is reclaimed')
    assert.deepEqual(re.stepsDone, ['add'])
    await s.nackOp('k1', { now: T0, retryAt: T0 + 10_000, error: 'boom' })
    assert.equal((await s.claimOp(T0 + 5001, 1000))?.opKey, 'k3', 'k3 lease expired; k1 backs off')
    await s.ackOp('k3', T0)
    assert.equal((await s.claimOp(T0 + 9000, 1000)), null, 'k1 not due yet')
    assert.equal((await s.enqueueOp(op('k3', 's3'), T0 + 20_000)).status, 'enqueued', 'done op can be planned again')
    await s.releaseOp('k3', { retryAt: T0 + 50_000 })
    assert.equal((await s.claimOp(T0 + 30_000, 1000))?.opKey, 'k1', 'k3 released: only k1 (backoff over) is due')
    await s.ackOp('k1', T0)
    assert.equal(await s.claimOp(T0 + 31_000, 1000), null, 'released op waits for retryAt')
    assert.equal((await s.claimOp(T0 + 50_000, 1000))?.opKey, 'k3')
    await s.nackOp('k3', { now: T0, retryAt: T0, error: 'e', failures: 2 })
    assert.equal((await s.claimOp(T0 + 60_000, 1000)).failures, 2)
    await s.deadLetterOp('k1', 'permanent', T0)
    assert.equal((await s.enqueueOp(op('k1', 's1'), T0)).status, 'dead_letter_exists')
    assert.equal(await s.countOps('dead'), 1)
  })

  test(`[${name}] write ledger, cursors, state, tombstones, lineage, audit, repos`, async () => {
    const s = make()
    await s.recordWrite({ at: T0, projectKey: 'issues', itemNodeId: 'I_1' })
    await s.recordWrite({ at: T0 + 100, projectKey: 'issues', itemNodeId: 'I_1' })
    await s.recordWrite({ at: T0 + 200, projectKey: 'pullRequests', itemNodeId: 'PR_1' })
    assert.equal(await s.countWrites(T0 + 50), 2)
    assert.equal(await s.lastWriteAt(), T0 + 200)
    assert.equal(await s.countItemWrites('I_1', T0), 2)
    assert.equal(await s.purgeWrites(T0 + 150), 2)
    await s.putCursor('sweep:R_1', { page: 3 }, T0)
    assert.deepEqual(await s.getCursor('sweep:R_1'), { page: 3 })
    assert.equal(await s.getCursor('none'), null)
    await s.putState('breaker', { openUntil: 5 })
    assert.deepEqual(await s.getState('breaker'), { openUntil: 5 })
    await s.putTombstone('issues', 'I_1', { until: T0 + 10, by: 'human' })
    assert.ok(await s.getTombstone('issues', 'I_1', T0 + 5))
    assert.equal(await s.getTombstone('issues', 'I_1', T0 + 11), null)
    await s.putLineage({ fromNodeId: 'I_1', toNodeId: 'I_2', at: T0 })
    await s.putLineage({ fromNodeId: 'I_1', toNodeId: 'I_2', at: T0 })
    assert.equal((await s.getLineageFrom('I_1')).length, 1)
    assert.equal((await s.getLineageTo('I_2'))[0].fromNodeId, 'I_1')
    await s.appendAudit({ at: T0, event: 'a' })
    await s.appendAudit({ at: T0, event: 'b' })
    assert.deepEqual((await s.listAudit({ limit: 5 })).map((a) => a.event), ['a', 'b'])
    await s.appendAudit({ at: T0 + 500, event: 'c' })
    assert.equal(await s.purgeAudit(T0 + 400), 2, 'rows older than the cutoff only')
    assert.deepEqual((await s.listAudit({ limit: 5 })).map((a) => a.event), ['c'])
    await s.putRepo({ nodeId: 'R_1', fullName: 'Otzaria/x', state: 'active' })
    assert.equal((await s.getRepo('R_1')).fullName, 'Otzaria/x')
    assert.equal((await s.listRepos()).length, 1)
  })
}
