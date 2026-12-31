import test from 'node:test'
import assert from 'node:assert/strict'
import { drain, stepsFor } from './executor.js'
import { createGithubWriter, assertAllowedMutation } from './githubWriter.js'
import { checkWriteBudget, classifyError, backoffMs } from './rateLimit.js'
import { buildRegistry } from '../projects/projectConfig.js'
import { createMemoryStore } from './store.memory.js'
import { planItem } from './planner.js'
import { normalizeItem } from './items.js'
import { createOpSink } from './sync.js'
import { repo, issue, pull, NOW, splitCfg, liveCfg, dryCfg } from './testFixtures.js'

let idc = 0
const hex = () => (0x10000000 + ++idc).toString(16)
function liveProject(id, number, spec) {
  return { id, number, fields: { nodes: Object.entries(spec).map(([name, opts]) => ({ id: `PVTSSF_${name.length}x${++idc}`, name, options: opts.map((o) => ({ name: o, id: hex() })) })) } }
}
function registryFor() {
  const cfg = splitCfg()
  const common = { Status: [], 'תחום': ['אתר', 'ליבת התוכנה'], 'ממתין': ['מתחזק'], 'מקור': ['אדם', 'אוטומציה', 'סוכן'], 'סנכרון': [] }
  const issues = liveProject('PVT_issuesproject1', 2, { ...common, Status: ['ממתין לסיווג', 'בעבודה', 'בסקירה'] })
  const prs = liveProject('PVT_prsproject0001', 7, { ...common, Status: ['בעבודה', 'בסקירה', 'מוזג', 'נסגר'], CI: [], 'סקירה': [], 'התנגשויות': [], 'מחבר': [], 'המתנה': [], 'איסויים': [], 'תלויות': [] })
  return { cfg, registry: buildRegistry(cfg, { issues, pullRequests: prs }), live: { issues, prs } }
}

function fakeWriter({ failOn = () => null } = {}) {
  const calls = []
  let n = 0
  return {
    calls,
    async addItem(a) { calls.push(['add', a]); const f = failOn('add', calls.length); if (f) throw f; return { itemId: `PVTI_item${++n}` } },
    async setFieldValue(a) { calls.push(['set', a]); const f = failOn('set', calls.length); if (f) throw f; return {} },
  }
}
const err = (msg, props) => Object.assign(new Error(msg), props)

async function enqueueItems(store, cfg, projectsCfg, items) {
  const sink = createOpSink({ store, cfg, now: NOW })
  for (const it of items) {
    const p = planItem({ item: it, tracked: null, repoRec: { name: 'otzaria', state: 'active', fork: false }, projectsCfg, cfg, now: NOW })
    await store.putItem(p.record, { expectV: 0 })
    await sink.push(p.ops)
  }
}
const mkClock = (start = NOW) => { let t = start; return { clock: () => t, sleep: async (ms) => { t += ms }, advance: (ms) => { t += ms } } }
const rn = (kind, raw) => normalizeItem(kind, raw, repo('otzaria'))
const run = (o) => drain({ rand: () => 0.5, ...o })

test('dry-run drain never calls the writer or the ledger', async () => {
  const { registry, cfg: pcfg } = registryFor()
  const store = createMemoryStore(); const w = fakeWriter(); const c = mkClock()
  const rep = await run({ store, cfg: dryCfg(), projectsCfg: pcfg, writer: w, getRegistry: async () => registry, ...c })
  assert.equal(rep.dryRun, true)
  assert.equal(w.calls.length, 0)
  assert.equal(await store.countWrites(0), 0)
})

test('live drain: add + fields per item, item marked added with its project item id, writes recorded in the ledger', async () => {
  const { registry, cfg: pcfg } = registryFor(); const cfg = liveCfg()
  const store = createMemoryStore(); const w = fakeWriter(); const c = mkClock()
  const r = repo('otzaria')
  await enqueueItems(store, cfg, pcfg, [rn('issue', issue(r, 1)), rn('pr', pull(r, 2))])
  const rep = await run({ store, cfg, projectsCfg: pcfg, writer: w, getRegistry: async () => registry, ...c })
  assert.equal(rep.opsDone, 2)
  assert.equal(rep.stoppedBy, null)
  // issue: add + source + status (area absent); PR: add + source + status + author
  assert.equal(rep.executedSteps + rep.skippedSteps, 3 + 4)
  assert.equal(await store.countWrites(0), rep.executedSteps)
  const adds = w.calls.filter((x) => x[0] === 'add')
  assert.equal(adds[0][1].projectId, registry.projectId('issues'), 'issue content goes to the Issues project')
  assert.equal(adds[1][1].projectId, registry.projectId('pullRequests'), 'PR content goes to the PR project')
  assert.match(adds[0][1].contentId, /^I_/); assert.match(adds[1][1].contentId, /^PR_/)
  const sets = w.calls.filter((x) => x[0] === 'set')
  for (const [, a] of sets) {
    const ownerProject = adds.find((x) => x[1].projectId === a.projectId)
    assert.ok(ownerProject, 'every field write targets a project that received the add')
    registry.assertOwnedBy(a.projectId === registry.projectId('issues') ? 'issues' : 'pullRequests', 'field', a.fieldId)
  }
  const recs = await store.listItems('pullRequests')
  assert.equal(recs[0].phase, 'added'); assert.match(recs[0].projectItemId, /^PVTI_/)
  const spacing = c.clock() - NOW
  assert.ok(spacing >= (rep.executedSteps - 1) * cfg.limits.spacingMs, 'at least 1.1s between mutations')
})

test('unknown-source option missing in the board is skipped (not failed, not invented)', async () => {
  const { registry, cfg: pcfg } = registryFor(); const cfg = liveCfg()
  const store = createMemoryStore(); const w = fakeWriter(); const c = mkClock()
  await enqueueItems(store, cfg, pcfg, [rn('issue', issue(repo('otzaria'), 1, { user: null }))])
  const rep = await run({ store, cfg, projectsCfg: pcfg, writer: w, getRegistry: async () => registry, ...c })
  assert.equal(rep.opsDone, 1)
  assert.equal(rep.skippedSteps, 1)
  assert.ok((await store.listAudit({ limit: 50 })).some((a) => a.decision === 'skipped_step' && a.reason === 'option_missing'))
})

test('partial failure: crash at step 3 -> resume continues from the first unfinished step; the add is not repeated', async () => {
  const { registry, cfg: pcfg } = registryFor(); const cfg = liveCfg()
  const store = createMemoryStore(); const c = mkClock()
  await enqueueItems(store, cfg, pcfg, [rn('pr', pull(repo('otzaria'), 2))])
  const w1 = fakeWriter({ failOn: (_k, n) => (n === 3 ? err('boom 502', { status: 502 }) : null) })
  const r1 = await run({ store, cfg, projectsCfg: pcfg, writer: w1, getRegistry: async () => registry, ...c })
  assert.equal(r1.retried, 1)
  assert.equal(r1.opsDone, 0)
  const [op] = await store.listOps()
  assert.deepEqual(op.stepsDone, ['add', 'field:source'].slice(0, 2).filter((s) => op.stepsDone.includes(s)))
  assert.ok(op.stepsDone.includes('add'))
  assert.equal(op.failures, 1)
  // "restart": new drain, writer healthy, after the backoff
  c.advance(10 * 60 * 1000)
  const w2 = fakeWriter()
  const r2 = await run({ store, cfg, projectsCfg: pcfg, writer: w2, getRegistry: async () => registry, ...c })
  assert.equal(r2.opsDone, 1)
  assert.equal(w2.calls.filter((x) => x[0] === 'add').length, 0, 'add step was already done, not repeated')
  assert.equal(w1.calls.length - 1 + w2.calls.length, stepsFor(op).length + 0, 'each step performed once overall (failed call excluded)')
  assert.equal((await store.listItems('pullRequests'))[0].phase, 'added')
})

test('crash with an expired lease: another worker re-claims and resumes', async () => {
  const { registry, cfg: pcfg } = registryFor(); const cfg = liveCfg()
  const store = createMemoryStore(); const c = mkClock()
  await enqueueItems(store, cfg, pcfg, [rn('issue', issue(repo('otzaria'), 1))])
  const claimed = await store.claimOp(c.clock(), cfg.queue.opLeaseMs)
  await store.markOpStep(claimed.opKey, 'add')
  const w = fakeWriter()
  assert.equal((await run({ store, cfg, projectsCfg: pcfg, writer: w, getRegistry: async () => registry, ...c })).opsDone, 0, 'lease still held')
  c.advance(cfg.queue.opLeaseMs + 1)
  const rep = await run({ store, cfg, projectsCfg: pcfg, writer: w, getRegistry: async () => registry, ...c })
  assert.equal(rep.opsDone, 1)
  assert.equal(w.calls.some((x) => x[0] === 'add' && x[1].contentId === claimed.content.nodeId), true, 'item id re-resolved through the idempotent add')
})

test('rate: 400 writes per hour cap; the rest is deferred and continues after the window, across a restart', async () => {
  const { registry, cfg: pcfg } = registryFor(); const cfg = liveCfg({ OTZ_INGEST_SPACING_MS: '1000', OTZ_INGEST_WRITES_PER_MINUTE: '80' })
  const store = createMemoryStore(); const c = mkClock(); const w = fakeWriter()
  const r = repo('otzaria')
  await enqueueItems(store, cfg, pcfg, Array.from({ length: 150 }, (_, i) => rn('issue', issue(r, i + 1))))
  const rep = await run({ store, cfg, projectsCfg: pcfg, writer: w, getRegistry: async () => registry, ...c })
  assert.equal(rep.stoppedBy, 'hour_limit')
  const done1 = w.calls.length
  assert.ok(done1 <= 400 && done1 >= 390, `capped near 400 (${done1})`)
  assert.ok(rep.deferred > 0)
  assert.ok(await store.countWrites(c.clock() - 3600000) <= 400)
  // restart: a fresh drain with the same store keeps respecting the persisted ledger
  const again = await run({ store, cfg, projectsCfg: pcfg, writer: fakeWriter(), getRegistry: async () => registry, ...c })
  assert.equal(again.executedSteps, 0)
  assert.equal(again.stoppedBy, 'hour_limit')
  c.advance(3600000 + 1000)
  const w3 = fakeWriter()
  const last = await run({ store, cfg, projectsCfg: pcfg, writer: w3, getRegistry: async () => registry, ...c })
  assert.equal(last.stoppedBy, null)
  assert.equal(await store.countOps('pending') + await store.countOps('in_progress'), 0)
  assert.equal(done1 + w3.calls.length, 150 * 3, 'every one of the 150 items got add + source + status exactly once')
})

test('minute cap and spacing: budget answers with the wait', async () => {
  const store = createMemoryStore(); const cfg = liveCfg()
  assert.equal((await checkWriteBudget(store, cfg, NOW)).ok, true)
  await store.recordWrite({ at: NOW, projectKey: 'issues', itemNodeId: 'I_1' })
  const b = await checkWriteBudget(store, cfg, NOW + 100)
  assert.deepEqual([b.ok, b.reason, b.waitMs], [false, 'spacing', 1000])
  for (let i = 0; i < 60; i++) await store.recordWrite({ at: NOW + i, projectKey: 'issues', itemNodeId: `I_${i}` })
  assert.equal((await checkWriteBudget(store, cfg, NOW + 5000)).reason, 'minute_limit')
})

test('permanent error goes to the dead letter, the next op still runs; transient retries with backoff', async () => {
  const { registry, cfg: pcfg } = registryFor(); const cfg = liveCfg()
  const store = createMemoryStore(); const c = mkClock()
  const r = repo('otzaria')
  await enqueueItems(store, cfg, pcfg, [rn('issue', issue(r, 1)), rn('issue', issue(r, 2))])
  const w = fakeWriter({ failOn: (k, n) => (n === 1 ? err('Could not resolve to a node', { code: 'NOT_FOUND' }) : null) })
  const rep = await run({ store, cfg, projectsCfg: pcfg, writer: w, getRegistry: async () => registry, ...c })
  assert.equal(rep.deadLettered, 1)
  assert.equal(rep.opsDone, 1)
  assert.equal((await store.listOps({ status: 'dead' })).length, 1)
  assert.deepEqual([classifyError({ status: 502 }).kind, classifyError({ code: 'FORBIDDEN' }).kind, classifyError({ status: 429 }).kind, classifyError({ code: 'field_missing' }).kind, classifyError(new Error('socket hang up')).kind], ['transient', 'permanent', 'rate_limit', 'skip', 'transient'])
  assert.ok(backoffMs(3, () => 0.5) > backoffMs(1, () => 0.5))
  assert.ok(backoffMs(30, () => 0.99) <= 30 * 60 * 1000)
})

test('too many attempts: transient failures end in the dead letter, not an endless loop', async () => {
  const { registry, cfg: pcfg } = registryFor(); const cfg = liveCfg()
  const store = createMemoryStore(); const c = mkClock()
  await enqueueItems(store, cfg, pcfg, [rn('issue', issue(repo('otzaria'), 1))])
  const w = fakeWriter({ failOn: () => err('boom', { status: 500 }) })
  for (let i = 0; i < cfg.queue.maxAttempts + 1; i++) { await run({ store, cfg, projectsCfg: pcfg, writer: w, getRegistry: async () => registry, ...c }); c.advance(31 * 60 * 1000) }
  assert.equal((await store.listOps({ status: 'dead' })).length, 1)
})

test('rate limit (429) trips the circuit breaker for 15 minutes; 10 consecutive failures also trip it', async () => {
  const { registry, cfg: pcfg } = registryFor(); const cfg = liveCfg()
  const store = createMemoryStore(); const c = mkClock()
  await enqueueItems(store, cfg, pcfg, [rn('issue', issue(repo('otzaria'), 1)), rn('issue', issue(repo('otzaria'), 2))])
  const w = fakeWriter({ failOn: () => err('secondary rate limit', { status: 403, rateLimited: true, retryAfterSec: 30 }) })
  const rep = await run({ store, cfg, projectsCfg: pcfg, writer: w, getRegistry: async () => registry, ...c })
  assert.equal(rep.stoppedBy, 'breaker_open')
  assert.equal(w.calls.length, 1, 'stopped after the first rate-limit answer')
  assert.equal(rep.nextEligibleAt, NOW + 15 * 60 * 1000)
  const w2 = fakeWriter()
  assert.equal((await run({ store, cfg, projectsCfg: pcfg, writer: w2, getRegistry: async () => registry, ...c })).stoppedBy, 'breaker_open')
  assert.equal(w2.calls.length, 0)
  c.advance(16 * 60 * 1000)
  assert.equal((await run({ store, cfg, projectsCfg: pcfg, writer: w2, getRegistry: async () => registry, ...c })).opsDone, 2)
})

test('kill switch (store flag) and registry problems both refuse to write', async () => {
  const { registry, cfg: pcfg } = registryFor(); const cfg = liveCfg()
  const store = createMemoryStore(); const c = mkClock(); const w = fakeWriter()
  await enqueueItems(store, cfg, pcfg, [rn('issue', issue(repo('otzaria'), 1))])
  await store.putState('kill', { on: true })
  assert.equal((await run({ store, cfg, projectsCfg: pcfg, writer: w, getRegistry: async () => registry, ...c })).stoppedBy, 'kill_switch')
  await store.putState('kill', { on: false })
  const broken = { ...registry, problems: [{ project: 'issues', code: 'field_missing' }] }
  assert.equal((await run({ store, cfg, projectsCfg: pcfg, writer: w, getRegistry: async () => broken, ...c })).stoppedBy, 'registry_problems')
  assert.equal(w.calls.length, 0)
  assert.equal((await run({ store, cfg: liveCfg({ OTZ_INGEST_DISABLE: 'all' }), projectsCfg: pcfg, writer: w, getRegistry: async () => registry, ...c })).stoppedBy, 'kill_switch')
})

test('IDs never mix: a PR op with an issue node id, or a foreign project id, is refused', async () => {
  const { registry, cfg: pcfg, live } = registryFor(); const cfg = liveCfg()
  const store = createMemoryStore(); const c = mkClock(); const w = fakeWriter()
  const r = repo('otzaria')
  const item = rn('pr', pull(r, 2))
  await enqueueItems(store, cfg, pcfg, [item])
  const [op] = await store.listOps()
  // corrupt the op: PR content carrying an issue node id
  await store.deadLetterOp(op.opKey, 'x', NOW)
  const bad = { ...op, opKey: 'bad1', supersedeKey: 'bad1', content: { ...op.content, nodeId: 'I_kwDOwrongkind' } }
  await store.enqueueOp(bad, NOW)
  const rep = await run({ store, cfg, projectsCfg: pcfg, writer: w, getRegistry: async () => registry, ...c })
  assert.equal(rep.deadLettered, 1)
  assert.equal(w.calls.length, 0)
  assert.throws(() => registry.assertOwnedBy('pullRequests', 'field', live.issues.fields.nodes[0].id), /foreign_id/)
  assert.throws(() => registry.assertOwnedBy('issues', 'project', live.prs.id), /foreign_id/)
})

test('github writer: only the two allowed mutations; refuses when writes are disabled; validates id kinds and value shape', async () => {
  const sent = []
  const gql = async (q, v) => { sent.push([q, v]); return q.includes('addProjectV2ItemById') ? { addProjectV2ItemById: { item: { id: 'PVTI_new1' } } } : { updateProjectV2ItemFieldValue: { projectV2Item: { id: 'PVTI_new1' } } } }
  const off = createGithubWriter({ graphql: gql, cfg: dryCfg() })
  await assert.rejects(off.addItem({ projectId: 'PVT_x1', contentId: 'I_abc' }), (e) => e.code === 'WRITES_DISABLED')
  assert.equal(sent.length, 0)
  const w = createGithubWriter({ graphql: gql, cfg: liveCfg() })
  assert.deepEqual(await w.addItem({ projectId: 'PVT_x1', contentId: 'PR_abc' }), { itemId: 'PVTI_new1' })
  await assert.rejects(w.addItem({ projectId: 'PVT_x1', contentId: 'R_repoid' }), /wrong_id_kind/)
  await assert.rejects(w.addItem({ projectId: 'PVTI_item', contentId: 'I_abc' }), /wrong_id_kind/)
  await w.setFieldValue({ projectId: 'PVT_x1', itemId: 'PVTI_new1', fieldId: 'PVTSSF_f1', value: { singleSelectOptionId: 'deadbeef' } })
  await assert.rejects(w.setFieldValue({ projectId: 'PVT_x1', itemId: 'PVTI_new1', fieldId: 'PVTSSF_f1', value: { text: 'a', date: 'b' } }), /exactly one/)
  await assert.rejects(w.setFieldValue({ projectId: 'PVT_x1', itemId: 'PVTI_new1', fieldId: 'PVT_notfield', value: { text: 'a' } }), /wrong_id_kind/)
  for (const q of ['mutation{deleteProjectV2Item(input:{projectId:"x",itemId:"y"}){deletedItemId}}', 'mutation{archiveProjectV2Item(input:{}){item{id}}}', 'mutation{addComment(input:{})}']) assert.throws(() => assertAllowedMutation(q), /not allowed/)
  assert.ok(sent.every(([q]) => !/delete|archive|addComment|issue\(/i.test(q)))
})


test('kill toggled during a drain stops before the next mutation and releases the op', async () => {
  const { registry, cfg: pcfg } = registryFor(); const cfg = liveCfg()
  const store = createMemoryStore(); const c = mkClock()
  await enqueueItems(store, cfg, pcfg, [rn('issue', issue(repo('otzaria'), 1))])
  let calls = 0
  const writer = { async addItem() { calls++; await store.putState('kill', { on: true }); return { itemId: 'PVTI_stop' } }, async setFieldValue() { calls++ } }
  const rep = await run({ store, cfg, projectsCfg: pcfg, writer, getRegistry: async () => registry, ...c })
  assert.equal(calls, 1)
  assert.equal(rep.stoppedBy, 'kill_switch')
  assert.equal(await store.countOps('pending'), 1)
})


test('maxOps and deadline stop the drain and leave the rest pending for the next tick', async () => {
  const { registry, cfg: pcfg } = registryFor(); const cfg = liveCfg()
  const mk = async () => { const s = createMemoryStore(); await enqueueItems(s, cfg, pcfg, [rn('issue', issue(repo('otzaria'), 1)), rn('issue', issue(repo('otzaria'), 2))]); return s }
  const total = await (await mk()).countOps('pending')
  const s1 = await mk(); const c1 = mkClock()
  const r1 = await run({ store: s1, cfg, projectsCfg: pcfg, writer: fakeWriter(), getRegistry: async () => registry, ...c1, maxOps: 1 })
  assert.equal(r1.opsDone, 1); assert.equal(await s1.countOps('pending'), total - 1)
  const s2 = await mk(); const c2 = mkClock()
  const w2 = fakeWriter()
  const r2 = await run({ store: s2, cfg, projectsCfg: pcfg, writer: w2, getRegistry: async () => registry, ...c2, deadlineAt: NOW })
  assert.equal(r2.stoppedBy, 'deadline'); assert.equal(w2.calls.length, 0); assert.equal(await s2.countOps('pending'), total)
})

test('queued add cannot restore content removed before drain', async () => {
  const { registry, cfg: pcfg } = registryFor(); const cfg = liveCfg()
  const store = createMemoryStore(); const c = mkClock(); const writer = fakeWriter()
  const item = rn('issue', issue(repo('otzaria'), 1))
  await enqueueItems(store, cfg, pcfg, [item])
  const rec = await store.getItem('issues', item.nodeId)
  await store.putItem({ ...rec, phase: 'removed_by_human' }, { expectV: rec.v })
  await run({ store, cfg, projectsCfg: pcfg, writer, getRegistry: async () => registry, ...c })
  assert.equal(writer.calls.length, 0)
  assert.equal((await store.getItem('issues', item.nodeId)).phase, 'removed_by_human')
})

test('an item already on the board keeps the Status / תחום / ממתין it has: the first intake only fills what is missing', async () => {
  const { registry, cfg: pcfg } = registryFor(); const cfg = liveCfg()
  const store = createMemoryStore(); const c = mkClock()
  const i = rn('issue', issue(repo('otzaria'), 1)); const p = rn('pr', pull(repo('otzaria'), 2)); const fresh = rn('issue', issue(repo('otzaria'), 3))
  await enqueueItems(store, cfg, pcfg, [i, p, fresh])
  const onBoard = { [i.nodeId]: { status: 'בעבודה', area: 'אתר' }, [p.nodeId]: { status: 'בעבודה' } }
  const asked = []; const sets = []
  let n = 0
  const writer = {
    async addItem({ contentId, readFields }) { asked.push(readFields); return { itemId: `PVTI_e${++n}`, existing: onBoard[contentId] ?? {} } },
    async setFieldValue({ fieldId, itemId }) { sets.push(`${itemId}:${fieldId}`); return {} },
  }
  const rep = await run({ store, cfg, projectsCfg: pcfg, writer, getRegistry: async () => registry, ...c })
  assert.equal(rep.opsDone, 3)
  assert.deepEqual(asked[0].map((f) => f.key), ['status', 'area', 'waiting'])
  assert.deepEqual(asked[1].map((f) => f.key), ['area'], 'the Status of a PR is derived from GitHub, so the service owns it')
  const has = (item, project, key) => sets.includes(`${item}:${registry.fieldId(project, key)}`)
  assert.equal(has('PVTI_e1', 'issues', 'status'), false, 'a status somebody set is not reset to triage')
  assert.equal(has('PVTI_e1', 'issues', 'source'), true)
  assert.equal(has('PVTI_e2', 'pullRequests', 'status'), true)
  assert.equal(has('PVTI_e3', 'issues', 'status'), true)
  const rec = await store.getItem('issues', i.nodeId)
  assert.deepEqual([rec.phase, rec.statusBy, rec.fields.status.optionName, rec.fields.area.optionName], ['added', 'human', 'בעבודה', 'אתר'])
  assert.equal((await store.getItem('issues', fresh.nodeId)).statusBy, 'ingest')
})

test('github writer: addItem reads the current values in the same mutation (no extra request), names travel as variables', async () => {
  const sent = []
  const gql = async (q, v) => { sent.push([q, v]); return { addProjectV2ItemById: { item: { id: 'PVTI_new1', f0: { name: 'בעבודה' }, f1: null } } } }
  const w = createGithubWriter({ graphql: gql, cfg: liveCfg() })
  const r = await w.addItem({ projectId: 'PVT_x1', contentId: 'I_abc', readFields: [{ key: 'status', name: 'Status' }, { key: 'area', name: 'תחום"){id}' }] })
  assert.deepEqual(r, { itemId: 'PVTI_new1', existing: { status: 'בעבודה' } })
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0][1], { p: 'PVT_x1', c: 'I_abc', n0: 'Status', n1: 'תחום"){id}' })
  assert.ok(!sent[0][0].includes('תחום'))
})

async function setupIssueProgress() {
  const { registry, cfg: pcfg } = registryFor(); const cfg = liveCfg()
  const store = createMemoryStore(), w = fakeWriter(), c = mkClock()
  const r = repo('otzaria'), item = rn('issue', issue(r, 92))
  await enqueueItems(store, cfg, pcfg, [item])
  const drainOpts = { store, cfg, projectsCfg: pcfg, writer: w, getRegistry: async () => registry, ...c }
  await run(drainOpts)
  const rec = await store.getItem('issues', item.nodeId)
  const progress = { onBoard: true, itemId: 'PVTI_fresh1', current: 'ממתין לסיווג', desired: 'בסקירה' }
  const plan = planItem({ item, tracked: rec, repoRec: { name: 'otzaria', state: 'active', fork: false }, projectsCfg: pcfg, cfg, now: c.clock(), enrichment: { issueProgress: progress } })
  await store.putItem(plan.record, { expectV: rec.v })
  await createOpSink({ store, cfg, now: c.clock() }).push(plan.ops)
  return { store, w, c, item, progress, drainOpts }
}

test('issue progress: reads after the write budget wait and writes to the fresh project item', async () => {
  const { store, w, c, item, progress, drainOpts } = await setupIssueProgress()
  let checks = 0
  const before = w.calls.length
  const beforeBudgetWait = c.clock()
  await run({ ...drainOpts, checkIssueProgress: async () => {
    checks += 1
    assert.ok(c.clock() > beforeBudgetWait)
    return progress
  } })
  assert.equal(checks, 1)
  assert.equal(w.calls.length, before + 1)
  assert.equal(w.calls.at(-1)[1].itemId, progress.itemId)
  assert.deepEqual((await store.getItem('issues', item.nodeId)).fields.status, { optionName: 'בסקירה' })
})

test('issue progress: pause for unavailable quota, then cancel an opted-out or closed issue', async () => {
  const { store, w, c, item, drainOpts } = await setupIssueProgress()
  const before = w.calls.length
  await run({ ...drainOpts, checkIssueProgress: async () => undefined })
  assert.equal(await store.countOps('pending'), 1)
  c.advance(5 * 60_000)
  await run({ ...drainOpts, checkIssueProgress: async () => null })
  assert.equal(await store.countOps('pending'), 0)
  assert.equal(w.calls.length, before)
  assert.deepEqual((await store.getItem('issues', item.nodeId)).fields.status, { optionName: 'ממתין לסיווג' })
})
