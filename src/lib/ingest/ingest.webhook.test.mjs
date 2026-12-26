import test from 'node:test'
import assert from 'node:assert/strict'
import { verifySignature, computeSignature } from './signature.js'
import { createIngestService } from './service.js'
import { createMemoryStore } from './store.memory.js'
import { createMongoStore } from './store.mongo.js'
import { createFakeMongoDb } from './fakeMongo.js'
import { reduceWebhook } from './events.js'
import { repo, issue, pull, user, iso, NOW, SECRET, splitCfg, dryCfg, liveCfg, deliver, issuesEvent, prEvent } from './testFixtures.js'

function setup({ cfg = dryCfg(), store = createMemoryStore(), github = null, clock } = {}) {
  let t = NOW
  const svc = createIngestService({ store, cfg, projectsCfg: splitCfg(), secret: SECRET, github, clock: clock ?? (() => t) })
  return { store, svc, tick: (ms) => { t += ms }, cfg }
}
const send = async (svc, ...a) => { const r = await svc.receiveWebhook(deliver(...a)); return r }
const itemsOf = async (store, key) => store.listItems(key)

test('signature: valid, tampered body, wrong secret, missing, sha1-only, short secret, malformed', () => {
  const raw = Buffer.from('{"a":1}')
  const good = computeSignature(SECRET, raw)
  assert.deepEqual(verifySignature(SECRET, raw, good), { ok: true })
  assert.equal(verifySignature(SECRET, Buffer.from('{"a":2}'), good).reason, 'signature_mismatch')
  assert.equal(verifySignature('another-secret-0123456789', raw, good).reason, 'signature_mismatch')
  assert.equal(verifySignature(SECRET, raw, undefined).reason, 'missing_signature')
  assert.equal(verifySignature(SECRET, raw, 'sha1=' + 'a'.repeat(40)).reason, 'bad_signature_format')
  assert.equal(verifySignature(SECRET, raw, 'sha256=zz').reason, 'bad_signature_format')
  assert.equal(verifySignature('short', raw, good).reason, 'secret_not_configured', 'fail closed without a real secret')
  assert.equal(verifySignature('', raw, good).ok, false)
})

test('receiver: bad signature gets 401 and touches nothing; oversized gets 413; bad ids get 400; bad JSON 400', async () => {
  const { svc, store } = setup()
  const r = repo('otzaria')
  const ev = deliver('issues', issuesEvent(r, 'opened', issue(r, 1)), { secret: 'wrong-secret-0123456789ab' })
  assert.equal((await svc.receiveWebhook(ev)).status, 401)
  assert.equal((await store.listInbox()).length, 0)
  assert.equal((await svc.receiveWebhook({ headers: { ...ev.headers, 'x-hub-signature-256': computeSignature(SECRET, ev.rawBody), 'x-github-delivery': 'x' }, rawBody: ev.rawBody })).status, 400)
  const big = Buffer.alloc(3 * 1024 * 1024, 'a')
  assert.equal((await svc.receiveWebhook({ headers: { 'x-hub-signature-256': computeSignature(SECRET, big) }, rawBody: big })).status, 413)
  assert.equal((await send(svc, 'issues', null, { body: '{not json' })).status, 400)
})

test('webhook flow: opened -> inbox -> processed -> item tracked in the Issues project, dry-run writes nothing to the queue', async () => {
  const { svc, store } = setup()
  const r = repo('otzaria'); const i = issue(r, 10)
  const res = await send(svc, 'issues', issuesEvent(r, 'opened', i))
  assert.deepEqual([res.status, res.body.status], [202, 'accepted'])
  const pr = await svc.processInbox()
  assert.equal(pr.processed, 1)
  const [rec] = await itemsOf(store, 'issues')
  assert.equal(rec.nodeId, i.node_id)
  assert.equal(rec.phase, 'planned', 'dry-run never marks queued/added')
  assert.equal((await store.listOps()).length, 0, 'dry-run enqueues no real write')
  const wouldWrite = (await store.listAudit({ limit: 50 })).filter((a) => a.decision === 'would_write')
  assert.equal(wouldWrite.length, 1)
  assert.equal(wouldWrite[0].project, 'issues')
  assert.equal((await store.getRepo(r.node_id)).fullName, 'Otzaria/otzaria', 'unknown repo is registered from the event')
})

test('live mode: the same event enqueues one add_item op (queued)', async () => {
  const { svc, store } = setup({ cfg: liveCfg() })
  const r = repo('otzaria'); const p = pull(r, 4)
  await send(svc, 'pull_request', prEvent(r, 'opened', p))
  await svc.processInbox()
  const ops = await store.listOps()
  assert.equal(ops.length, 1)
  assert.equal(ops[0].project, 'pullRequests')
  assert.equal(ops[0].type, 'add_item')
  assert.equal((await itemsOf(store, 'pullRequests'))[0].phase, 'queued')
  assert.equal((await itemsOf(store, 'issues')).length, 0, 'PR id never lands in the Issues project')
})

test('replay: same delivery id twice is processed once; same id with a different body is rejected (409)', async () => {
  const { svc, store } = setup({ cfg: liveCfg() })
  const r = repo('otzaria'); const i = issue(r, 1)
  const ev = deliver('issues', issuesEvent(r, 'opened', i), { id: 'delivery-0001-aaaa' })
  assert.equal((await svc.receiveWebhook(ev)).body.status, 'accepted')
  const again = await svc.receiveWebhook(ev)
  assert.deepEqual([again.status, again.body.status], [200, 'duplicate'])
  await svc.processInbox()
  assert.equal((await svc.receiveWebhook(ev)).body.status, 'duplicate', 'still duplicate after processing')
  const tampered = deliver('issues', issuesEvent(r, 'opened', { ...i, number: 99 }), { id: 'delivery-0001-aaaa' })
  assert.equal((await svc.receiveWebhook(tampered)).status, 409)
  assert.equal((await store.listOps()).length, 1)
  assert.equal((await store.listInbox()).length, 0)
})

test('idempotency: the same issue arriving under different delivery ids (GitHub redelivery) creates one record and one op', async () => {
  const { svc, store } = setup({ cfg: liveCfg() })
  const r = repo('otzaria'); const i = issue(r, 1)
  for (let k = 0; k < 3; k++) await send(svc, 'issues', issuesEvent(r, 'opened', i), { id: `delivery-redeliver-${k}-aaaa` })
  await svc.processInbox()
  assert.equal((await itemsOf(store, 'issues')).length, 1)
  assert.equal((await store.listOps()).length, 1)
})

test('out of order: closed arrives before opened - the older opened event does not reopen the item', async () => {
  const { svc, store } = setup({ cfg: liveCfg() })
  const r = repo('otzaria')
  const base = issue(r, 3, { updated_at: iso(-3) })
  const closed = { ...base, state: 'closed', state_reason: 'completed', closed_at: iso(-1), updated_at: iso(-1) }
  await send(svc, 'issues', issuesEvent(r, 'closed', closed))
  await send(svc, 'issues', issuesEvent(r, 'opened', base))
  await svc.processInbox()
  const [rec] = await itemsOf(store, 'issues')
  assert.equal(rec.state, 'closed')
  assert.equal((await store.listAudit({ limit: 50 })).filter((a) => a.reason === 'stale_event').length, 1)
})

test('out of order: reopened then a replayed (older) closed - final state is open', async () => {
  const { svc, store } = setup({ cfg: liveCfg() })
  const r = repo('otzaria')
  const base = issue(r, 3, { updated_at: iso(-3) })
  const closed = { ...base, state: 'closed', closed_at: iso(-2), updated_at: iso(-2) }
  const reopened = { ...base, state: 'open', updated_at: iso(-1) }
  await send(svc, 'issues', issuesEvent(r, 'opened', base))
  await send(svc, 'issues', issuesEvent(r, 'closed', closed))
  await send(svc, 'issues', issuesEvent(r, 'reopened', reopened))
  await send(svc, 'issues', issuesEvent(r, 'closed', closed), { id: 'delivery-replay-closed-a' })
  await svc.processInbox({ max: 10 })
  assert.equal((await itemsOf(store, 'issues'))[0].state, 'open')
})

test('PR lifecycle: draft -> ready_for_review -> closed(merged) updates status via set_fields after the item is on the board', async () => {
  const { svc, store } = setup({ cfg: liveCfg() })
  const r = repo('otzaria')
  const p0 = pull(r, 8, { draft: true, updated_at: iso(-3) })
  await send(svc, 'pull_request', prEvent(r, 'opened', p0))
  await svc.processInbox()
  let [op] = await store.listOps()
  assert.equal(op.fields.status.optionName, 'בעבודה')
  const rec = await store.getItem('pullRequests', p0.node_id)
  await store.ackOp(op.opKey, NOW)
  await store.putItem({ ...rec, phase: 'added', projectItemId: 'PVTI_x' }, { expectV: rec.v })
  await send(svc, 'pull_request', prEvent(r, 'ready_for_review', { ...p0, draft: false, updated_at: iso(-2) }))
  await svc.processInbox()
  op = (await store.listOps({ status: 'pending' }))[0]
  assert.equal(op.type, 'set_fields')
  assert.equal(op.fields.status.optionName, 'בסקירה')
  await send(svc, 'pull_request', prEvent(r, 'closed', { ...p0, draft: false, state: 'closed', merged_at: iso(-1), closed_at: iso(-1), updated_at: iso(-1) }))
  await svc.processInbox()
  const final = (await store.listOps({ status: 'pending' }))
  assert.equal(final.length, 1, 'pending set_fields ops of one item are merged')
  assert.equal(final[0].fields.status.optionName, 'מוזג', 'merged status wins over the pending review status')
})

test('transfer: new node id is ingested, old->new lineage recorded, fields copied from the old item, old item not removed', async () => {
  const { svc, store } = setup({ cfg: liveCfg() })
  const a = repo('alpha'); const b = repo('beta')
  const old = issue(a, 5, { updated_at: iso(-4) })
  await send(svc, 'issues', issuesEvent(a, 'opened', old))
  await svc.processInbox()
  const oldRec = await store.getItem('issues', old.node_id)
  await store.putItem({ ...oldRec, phase: 'added', projectItemId: 'PVTI_old', fields: { ...oldRec.fields, status: { optionName: 'בעבודה' }, area: { optionName: 'אתר' } } }, { expectV: oldRec.v })
  const ni = issue(b, 2, { updated_at: iso(-1) })
  await send(svc, 'issues', { action: 'transferred', issue: { ...old, updated_at: iso(-1) }, repository: a, sender: user('bob'), changes: { new_issue: ni, new_repository: b } })
  await svc.processInbox()
  const newRec = await store.getItem('issues', ni.node_id)
  assert.equal(newRec.repoNodeId, b.node_id)
  assert.equal(newRec.fields.status.optionName, 'בעבודה', 'status copied from the old item')
  assert.equal(newRec.fields.area.optionName, 'אתר')
  assert.equal(newRec.transferredFrom, old.node_id)
  const lin = await store.getLineageFrom(old.node_id)
  assert.deepEqual(lin.map((l) => [l.toNodeId, l.fromKey, l.toKey]), [[ni.node_id, 'alpha#5', 'beta#2']])
  const after = await store.getItem('issues', old.node_id)
  assert.equal(after.transferredTo, ni.node_id)
  assert.equal(after.phase, 'added', 'old board item is never removed by the service')
  // an event on the superseded old node does nothing
  await send(svc, 'issues', issuesEvent(a, 'closed', { ...old, state: 'closed', updated_at: iso(-0.5) }))
  await svc.processInbox()
  assert.equal((await store.listAudit({ limit: 100 })).filter((x) => x.reason === 'superseded_by_transfer').length, 1)
})

test('transfer + opened for the new issue in either order gives one record and copied fields', async () => {
  for (const openedFirst of [true, false]) {
    const { svc, store } = setup({ cfg: liveCfg() })
    const a = repo('alpha'); const b = repo('beta')
    const old = issue(a, 5, { updated_at: iso(-4) })
    await send(svc, 'issues', issuesEvent(a, 'opened', old)); await svc.processInbox()
    const oldRec = await store.getItem('issues', old.node_id)
    await store.putItem({ ...oldRec, fields: { ...oldRec.fields, status: { optionName: 'בסקירה' } } }, { expectV: oldRec.v })
    const ni = issue(b, 2, { updated_at: iso(-1) })
    const tr = { action: 'transferred', issue: { ...old, updated_at: iso(-1) }, repository: a, sender: user('bob'), changes: { new_issue: ni, new_repository: b } }
    if (openedFirst) await send(svc, 'issues', issuesEvent(b, 'opened', ni))
    await send(svc, 'issues', tr)
    if (!openedFirst) await send(svc, 'issues', issuesEvent(b, 'opened', ni))
    await svc.processInbox({ max: 10 })
    const recs = (await itemsOf(store, 'issues')).filter((r) => r.nodeId === ni.node_id)
    assert.equal(recs.length, 1, `openedFirst=${openedFirst}`)
    assert.equal(recs[0].fields.status.optionName, 'בסקירה', `openedFirst=${openedFirst}`)
    assert.equal(recs[0].transferredFrom, old.node_id)
  }
})

test('repository events: rename keeps item identity, archived stops new items, deleted marks the repo', async () => {
  const { svc, store } = setup({ cfg: liveCfg() })
  const r = repo('otzaria'); const i = issue(r, 1)
  await send(svc, 'issues', issuesEvent(r, 'opened', i)); await svc.processInbox()
  const renamed = { ...r, name: 'otzaria2', full_name: 'Otzaria/otzaria2' }
  await send(svc, 'repository', { action: 'renamed', repository: renamed, changes: { repository: { name: { from: 'otzaria' } } }, sender: user('bob') })
  await svc.processInbox()
  const rr = await store.getRepo(r.node_id)
  assert.equal(rr.fullName, 'Otzaria/otzaria2')
  assert.ok(rr.previousNames.includes('Otzaria/otzaria'))
  assert.equal((await itemsOf(store, 'issues')).length, 1, 'the item record is unaffected by the rename')
  await send(svc, 'repository', { action: 'archived', repository: { ...renamed, archived: true }, sender: user('bob') }); await svc.processInbox()
  const i2 = issue(renamed, 2)
  await send(svc, 'issues', issuesEvent({ ...renamed, archived: true }, 'opened', i2)); await svc.processInbox()
  assert.equal(await store.getItem('issues', i2.node_id), null, 'no new items from an archived repo')
  assert.equal((await itemsOf(store, 'issues')).length, 1, 'existing item stays')
  await send(svc, 'repository', { action: 'deleted', repository: { ...renamed, archived: true }, sender: user('bob') }); await svc.processInbox()
  assert.equal((await store.getRepo(r.node_id)).state, 'deleted')
})

test('manual removal from the board (projects_v2_item deleted) leaves a tombstone: the item is not added again', async () => {
  const { svc, store } = setup({ cfg: liveCfg() })
  const r = repo('otzaria'); const i = issue(r, 1, { updated_at: iso(-3) })
  await send(svc, 'issues', issuesEvent(r, 'opened', i)); await svc.processInbox()
  const rec = await store.getItem('issues', i.node_id)
  await store.putItem({ ...rec, phase: 'added', projectItemId: 'PVTI_1' }, { expectV: rec.v })
  await send(svc, 'projects_v2_item', { action: 'deleted', projects_v2_item: { node_id: 'PVTI_1', project_node_id: 'PVT_x', content_node_id: i.node_id, content_type: 'Issue' }, sender: user('alice') })
  await svc.processInbox()
  assert.equal((await store.getItem('issues', i.node_id)).phase, 'removed_by_human')
  const before = (await store.listOps()).length
  await send(svc, 'issues', issuesEvent(r, 'reopened', { ...i, updated_at: iso(-1) })); await svc.processInbox()
  assert.equal((await store.listOps()).length, before)
})

test('ignored / unsupported events and kill switches', async () => {
  const { svc, store } = setup()
  const r = repo('otzaria')
  assert.equal((await send(svc, 'ping', { zen: 'x' })).body.reason, 'ping')
  assert.equal((await send(svc, 'issues', issuesEvent(r, 'milestoned', issue(r, 1)))).body.reason, 'unsupported_action')
  assert.equal((await send(svc, 'star', { action: 'created' })).body.reason, 'unsupported_event')
  assert.equal((await send(svc, 'issues', issuesEvent(r, 'opened', { ...issue(r, 1), node_id: 'PR_kwDObad' }))).status, 400, 'wrong id kind is an invalid payload')
  assert.equal(reduceWebhook('pull_request', { action: 'locked' }).reason, 'unsupported_action')
  const off = setup({ cfg: dryCfg({ OTZ_INGEST_DISABLE: 'issues.closed' }) })
  assert.equal((await send(off.svc, 'issues', issuesEvent(r, 'closed', issue(r, 1)))).body.status, 'event_disabled')
  const killed = setup({ cfg: dryCfg({ OTZ_INGEST_DISABLE: 'all' }) })
  assert.equal((await send(killed.svc, 'issues', issuesEvent(r, 'opened', issue(r, 1)))).body.status, 'disabled')
  assert.equal((await killed.store.listInbox()).length, 0)
  await svc.setKill(true, 'test')
  assert.equal((await send(svc, 'issues', issuesEvent(r, 'opened', issue(r, 1)))).body.status, 'disabled')
  assert.equal((await svc.processInbox()).stoppedBy, 'kill_switch')
  await svc.setKill(false)
  assert.equal((await send(svc, 'issues', issuesEvent(r, 'opened', issue(r, 1)))).body.status, 'accepted')
  void store
})

for (const [name, mkStore] of [['memory', () => createMemoryStore()], ['mongo', () => createMongoStore(createFakeMongoDb())]]) {
  test(`[${name}] restart safety: a new service instance continues from the stored inbox, no event lost or doubled`, async () => {
    const store = mkStore()
    const r = repo('otzaria'); const i1 = issue(r, 1); const i2 = issue(r, 2)
    const first = setup({ cfg: liveCfg(), store })
    await send(first.svc, 'issues', issuesEvent(r, 'opened', i1), { id: 'delivery-restart-1-aaa' })
    await send(first.svc, 'issues', issuesEvent(r, 'opened', i2), { id: 'delivery-restart-2-aaa' })
    // process dies after claiming but before finishing: simulate by claiming through the store and walking away
    const claimed = await store.inboxClaim(NOW, 10, 1000)
    assert.equal(claimed.length, 2)
    const second = setup({ cfg: liveCfg(), store, clock: () => NOW + 5000 })
    const rep = await second.svc.processInbox()
    assert.equal(rep.processed, 2, 'expired leases are reclaimed by the new instance')
    assert.equal((await store.listItems('issues')).length, 2)
    assert.equal((await store.listOps()).length, 2)
    assert.equal((await send(second.svc, 'issues', issuesEvent(r, 'opened', i1), { id: 'delivery-restart-1-aaa' })).body.status, 'duplicate', 'delivery ids survive the restart')
    const third = setup({ cfg: liveCfg(), store, clock: () => NOW + 9000 })
    assert.equal((await third.svc.processInbox()).processed, 0)
    assert.equal((await store.listOps()).length, 2)
  })
}

test('dead letter: a payload that keeps failing is parked, others continue', async () => {
  const store = createMemoryStore()
  const { svc } = setup({ cfg: liveCfg(), store })
  const r = repo('otzaria')
  await send(svc, 'issues', issuesEvent(r, 'opened', issue(r, 1)))
  const bad = { id: 'poison-aaaaaaaa', event: 'issues', action: 'opened', receivedAt: NOW, envelope: { event: 'issues', action: 'opened', item: null, repo: null } }
  await store.inboxPut(bad)
  const rep = await svc.processInbox()
  assert.equal(rep.processed, 1)
  assert.equal(rep.dead, 1, 'TypeError on a malformed envelope is permanent')
  assert.deepEqual((await store.listInbox({ status: 'dead' })).map((e) => e.id), ['poison-aaaaaaaa'])
})


test('removing the same content from a foreign board does not tombstone our board', async () => {
  const { svc, store } = setup({ cfg: liveCfg() })
  const r = repo('otzaria'); const i = issue(r, 1)
  await send(svc, 'issues', issuesEvent(r, 'opened', i)); await svc.processInbox()
  const rec = await store.getItem('issues', i.node_id)
  await store.putItem({ ...rec, phase: 'added', projectItemId: 'PVTI_ours' }, { expectV: rec.v })
  await send(svc, 'projects_v2_item', { action: 'deleted', projects_v2_item: { node_id: 'PVTI_foreign', project_node_id: 'PVT_foreign', content_node_id: i.node_id }, sender: user('alice') })
  await svc.processInbox()
  assert.equal((await store.getItem('issues', i.node_id)).phase, 'added')
  assert.equal(await store.getTombstone('issues', i.node_id, NOW), null)
})
