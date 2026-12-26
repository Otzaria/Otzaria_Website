/** אירועים שאבדו ואירועים כפולים (PLAN §9): ה-reconcile משלים כל webhook שלא הגיע, וכל מסלול כפול נגמר ברשומה אחת ובפעולה אחת. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createIngestService } from './service.js'
import { createMemoryStore } from './store.memory.js'
import { createMongoStore } from './store.mongo.js'
import { createFakeMongoDb } from './fakeMongo.js'
import { createGithubReader, assertReadOnlyGraphql, assertReadOnlyTransport } from './githubRead.js'
import { runIngestTask } from './runner.js'
import { fakeGraphql, fakeTransport, gqlNode } from './testWorld.js'
import { repo, issue, pull, user, iso, NOW, SECRET, splitCfg, liveCfg, deliver, issuesEvent } from './testFixtures.js'

const HOUR = 3600 * 1000
const DAY = 24 * HOUR
/** שירות חי עם מאגר שכבר נקלט: כל הפריטים "בלוח", ומעכשיו אף webhook לא מגיע. */
async function settled({ store = createMemoryStore(), cfg = liveCfg() } = {}) {
  let t = NOW
  const a = repo('alpha', { open_issues_count: 3 }); const b = repo('beta', { open_issues_count: 1 })
  const i1 = issue(a, 1, { updated_at: iso(-3) }); const i2 = issue(a, 2, { updated_at: iso(-3) }); const p3 = pull(a, 3, { updated_at: iso(-3) }); const b1 = issue(b, 1, { updated_at: iso(-3) })
  const w = { repos: [a, b], items: { alpha: [i1, i2, p3], beta: [b1] }, signals: { alpha: [gqlNode(p3, { reviewDecision: 'REVIEW_REQUIRED', latestReviews: { nodes: [] } })], beta: [] } }
  const github = createGithubReader(assertReadOnlyTransport(fakeTransport(w)), { gql: assertReadOnlyGraphql(fakeGraphql(w)), sleep: async () => {} })
  const svc = createIngestService({ store, cfg, projectsCfg: splitCfg(), secret: SECRET, github, clock: () => t })
  await runIngestTask(svc, 'nightly')
  const settle = async () => {
    for (const op of await store.listOps({ status: 'pending' })) {
      await store.ackOp(op.opKey, t)
      const rec = await store.getItem(op.project, op.content.nodeId)
      await store.putItem({ ...rec, phase: 'added', projectItemId: rec.projectItemId ?? `PVTI_${op.content.number}` }, { expectV: rec.v })
    }
  }
  await settle()
  return { w, a, b, i1, i2, p3, b1, store, svc, github, settle, at: () => t, later: (ms) => { t += ms }, pending: () => store.listOps({ status: 'pending' }), bump: () => new Date(t).toISOString() }
}

const LOST = {
  'issue opened': [(d) => { d.w.items.alpha.push(issue(d.a, 9, { updated_at: d.bump() })) }, async (d) => assert.deepEqual((await d.pending()).map((o) => [o.type, o.project, o.content.key]), [['add_item', 'issues', 'alpha#9']])],
  'pull request opened': [(d) => { const p = pull(d.a, 9, { updated_at: d.bump() }); d.w.items.alpha.push(p); d.w.signals.alpha.push(gqlNode(p)) }, async (d) => assert.deepEqual((await d.pending()).map((o) => [o.type, o.project, o.content.key]), [['add_item', 'pullRequests', 'alpha#9']])],
  'issue closed': [(d) => Object.assign(d.i1, { state: 'closed', closed_at: d.bump(), updated_at: d.bump() }), async (d) => assert.equal((await d.store.getItem('issues', d.i1.node_id)).state, 'closed')],
  'pull request merged': [(d) => { Object.assign(d.p3, { state: 'closed', merged_at: d.bump(), closed_at: d.bump(), updated_at: d.bump() }); d.w.signals.alpha = [] }, async (d) => assert.deepEqual((await d.pending()).map((o) => o.fields.status?.optionName), ['מוזג'])],
  'converted to draft': [(d) => { Object.assign(d.p3, { draft: true, updated_at: d.bump() }); d.w.signals.alpha = [gqlNode(d.p3, { isDraft: true })] }, async (d) => assert.equal((await d.pending())[0].fields.status.optionName, 'בעבודה')],
  'review submitted': [(d) => { d.p3.updated_at = d.bump(); d.w.signals.alpha = [gqlNode(d.p3)] }, async (d) => assert.equal((await d.pending())[0].fields.review.optionName, 'אושר')],
  'label added': [(d) => Object.assign(d.i1, { labels: [{ name: 'auto-report' }], updated_at: d.bump() }), async (d) => assert.deepEqual((await d.pending()).map((o) => o.fields), [{ source: { optionName: 'אוטומציה' } }]), ['incremental', 'nightly']],
  'repository created with an issue': [(d) => { const c = repo('gamma'); d.w.repos.push(c); d.w.items.gamma = [issue(c, 1, { updated_at: d.bump() })] }, async (d) => assert.deepEqual((await d.pending()).map((o) => o.content.key), ['gamma#1'])],
  'repository renamed': [(d) => { Object.assign(d.b, { name: 'beta2', full_name: 'Otzaria/beta2' }); d.w.items.beta2 = d.w.items.beta; delete d.w.items.beta }, async (d) => {
    assert.deepEqual([(await d.store.getRepo(d.b.node_id)).fullName, (await d.pending()).length, (await d.store.listItems('issues')).filter((r) => r.repoNodeId === d.b.node_id).length], ['Otzaria/beta2', 0, 1])
  }],
  'repository transferred out': [(d) => { d.w.repos.splice(1, 1); d.w.gone = { [d.b.id]: { status: 200, headers: {}, body: { owner: { login: 'elsewhere' }, full_name: 'elsewhere/beta' } } } }, async (d) => assert.equal((await d.store.getRepo(d.b.node_id)).reason, 'transferred_out')],
}
for (const [name, [change, check, tasks = ['incremental', 'hourly', 'nightly']]] of Object.entries(LOST)) {
  test(`lost webhook: ${name} is recovered by ${tasks.join(', ')}, and a second run adds nothing`, async () => {
    for (const task of tasks) {
      const d = await settled()
      assert.equal((await d.pending()).length, 0)
      d.later(HOUR); change(d); d.later(HOUR)
      await runIngestTask(d.svc, task)
      await check(d)
      const n = (await d.pending()).length
      d.later(HOUR)
      await runIngestTask(d.svc, task)
      assert.equal((await d.pending()).length, n, `${task} twice`)
    }
  })
}

test('lost webhook: CI and review state that change without touching updated_at are recovered hourly', async () => {
  const d = await settled()
  d.w.signals.alpha = [gqlNode(d.p3, { reviewDecision: 'REVIEW_REQUIRED', latestReviews: { nodes: [] }, commits: { nodes: [{ commit: { oid: 'x', statusCheckRollup: { state: 'FAILURE', contexts: { totalCount: 1 } } } }] } })]
  d.later(HOUR)
  await runIngestTask(d.svc, 'hourly')
  const [op] = await d.pending()
  assert.deepEqual([op.fields.ci.optionName, op.fields.waiting.optionName], ['נכשל', 'מחבר ה-PR'])
})

test('lost webhook: a transferred issue keeps its Status and תחום and its lineage, whichever repository is read first', async () => {
  for (const [from, to] of [['alpha', 'beta'], ['beta', 'alpha']]) {
    const d = await settled()
    const src = from === 'alpha' ? d.i1 : d.b1; const srcRepo = from === 'alpha' ? d.a : d.b; const dst = from === 'alpha' ? d.b : d.a
    const rec = await d.store.getItem('issues', src.node_id)
    await d.store.putItem({ ...rec, statusBy: 'human', fields: { ...rec.fields, status: { optionName: 'בעבודה' }, area: { optionName: 'אתר' } } }, { expectV: rec.v })
    d.later(HOUR)
    const moved = issue(dst, 50, { updated_at: d.bump(), repository_url: `https://api.github.com/repos/${dst.full_name}` })
    d.w.items[from] = d.w.items[from].filter((x) => x !== src); d.w.items[to].push(moved)
    d.w.moved = { [`${srcRepo.name}/${src.number}`]: moved } // GitHub מפנה את הכתובת הישנה ל-issue החדש
    await runIngestTask(d.svc, 'hourly')
    const now = await d.store.getItem('issues', moved.node_id)
    assert.deepEqual([now.fields.status.optionName, now.fields.area?.optionName, now.repoNodeId, now.key, now.transferredFrom], ['בעבודה', 'אתר', dst.node_id, `${to}#50`, src.node_id], from)
    assert.equal((await d.store.getItem('issues', src.node_id)).transferredTo, moved.node_id)
    const ops = await d.pending()
    assert.deepEqual([...new Set(ops.map((o) => o.content.nodeId))], [moved.node_id])
    assert.equal(ops.length, 1); assert.equal(ops[0].fields.status.optionName, 'בעבודה')
    await runIngestTask(d.svc, 'hourly')
    assert.equal((await d.pending()).length, 1)
  }
})

test('events dropped while the kill switch is on (or while the site gate answers 503) are recovered after resume', async () => {
  const d = await settled()
  await d.svc.setKill(true)
  d.later(HOUR)
  const i = issue(d.a, 9, { updated_at: d.bump() }); d.w.items.alpha.push(i)
  assert.equal((await d.svc.receiveWebhook(deliver('issues', issuesEvent(d.a, 'opened', i)))).body.status, 'disabled')
  for (const task of ['tick', 'incremental', 'hourly', 'nightly']) await runIngestTask(d.svc, task)
  assert.equal((await d.pending()).length, 0, 'nothing moves while killed')
  await d.svc.setKill(false)
  await runIngestTask(d.svc, 'incremental')
  assert.deepEqual((await d.pending()).map((o) => o.content.key), ['alpha#9'])
})

for (const [name, mkStore] of [['memory', () => createMemoryStore()], ['mongo', () => createMongoStore(createFakeMongoDb())]]) {
  test(`[${name}] duplicates: the same new issue through the webhook, a redelivery, incremental, hourly and nightly ends in one record and one op`, async () => {
    const d = await settled({ store: mkStore() })
    d.later(HOUR)
    const i = issue(d.a, 9, { updated_at: d.bump() }); d.w.items.alpha.push(i)
    for (const id of ['delivery-dup-1-aaa', 'delivery-dup-2-aaa', 'delivery-dup-1-aaa']) await d.svc.receiveWebhook(deliver('issues', issuesEvent(d.a, 'opened', i, { sender: user('bob') }), { id }))
    for (const task of ['tick', 'incremental', 'hourly', 'nightly', 'tick']) await runIngestTask(d.svc, task)
    assert.equal((await d.store.listItems('issues')).filter((r) => r.nodeId === i.node_id).length, 1)
    assert.deepEqual((await d.pending()).map((o) => [o.type, o.content.key]), [['add_item', 'alpha#9']])
  })

  test(`[${name}] nightly clears expired delivery ids, old write-ledger rows and old audit rows, and keeps the fresh ones`, async () => {
    const d = await settled({ store: mkStore() })
    await d.store.claimDelivery('old-delivery', 'h', NOW - 8 * DAY, 1000)
    await d.store.claimDelivery('new-delivery', 'h', NOW - DAY, 1000)
    await d.store.recordWrite({ at: NOW - 3 * DAY, projectKey: 'issues', itemNodeId: 'I_1' })
    await d.store.recordWrite({ at: NOW - HOUR, projectKey: 'issues', itemNodeId: 'I_1' })
    await d.store.appendAudit({ at: NOW - 40 * DAY, event: 'old' })
    await runIngestTask(d.svc, 'nightly')
    assert.equal((await d.store.claimDelivery('old-delivery', 'other', NOW, 1000)).status, 'new')
    assert.equal((await d.store.claimDelivery('new-delivery', 'other', NOW, 1000)).status, 'conflict')
    assert.equal(await d.store.countWrites(0), 1)
    assert.ok(!(await d.store.listAudit({ limit: 1000 })).some((a) => a.event === 'old'))
    assert.ok((await d.store.listAudit({ limit: 1000 })).length > 0)
  })
}

test('first intake in batches: only the allowlisted repository is written; widening the list adds the next one on the following incremental, without repeating the first', async () => {
  const store = createMemoryStore()
  const only = await settled({ store, cfg: liveCfg({ OTZ_INGEST_REPOS_ALLOW: 'beta' }) })
  const repoOf = async () => [...new Set((await store.listOps()).map((o) => o.content.repoNodeId))].sort()
  assert.deepEqual(await repoOf(), [only.b.node_id])
  const svc = createIngestService({ store, cfg: liveCfg({ OTZ_INGEST_REPOS_ALLOW: 'beta,alpha' }), projectsCfg: splitCfg(), secret: SECRET, github: only.github, clock: () => NOW + HOUR })
  await runIngestTask(svc, 'incremental')
  assert.deepEqual([...new Set((await only.pending()).map((o) => o.content.repoNodeId))], [only.a.node_id])
  assert.equal((await store.listOps()).length, 4)
})
