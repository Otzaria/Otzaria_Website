/** מצב תפעולי (PLAN §19): כל המספרים שהדוח היומי צריך, מהאחסון בלבד, בלי שמות מאגרים בשדות החדשים. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createIngestService } from './service.js'
import { alertTexts, detailRows, gapRows, headlineNumbers, runRows, syncState } from '../adminBoardSync/boardSyncTerms.js'
import { createMemoryStore } from './store.memory.js'
import { createGithubReader, assertReadOnlyTransport } from './githubRead.js'
import { runIngestTask } from './runner.js'
import { fakeTransport } from './testWorld.js'
import { repo, issue, pull, NOW, SECRET, splitCfg, liveCfg, dryCfg, deliver, issuesEvent, iso } from './testFixtures.js'

const HOUR = 3600 * 1000
function setup({ cfg = liveCfg(), writer = null, getRegistry = null, github = true } = {}) {
  let t = NOW
  const store = createMemoryStore()
  const a = repo('alpha', { open_issues_count: 3 }); const secret = repo('hush', { private: true, open_issues_count: 1 }); const old = repo('old', { archived: true })
  const w = { repos: [a, secret, old], items: { alpha: [issue(a, 1), issue(a, 2), pull(a, 3)], hush: [issue(secret, 1)], old: [] } }
  const reader = github ? createGithubReader(assertReadOnlyTransport(fakeTransport(w)), { sleep: async () => {} }) : null
  const svc = createIngestService({ store, cfg, projectsCfg: splitCfg(), secret: SECRET, github: reader, writer, getRegistry, clock: () => t })
  return { store, svc, w, a, later: (ms) => { t += ms } }
}

test('runIngestTask passes a bounded drain budget (maxOps + deadline) to the service', async () => {
  const seen = []
  const svc = { processInbox: async () => ({}), drain: async (o) => { seen.push(o); return {} } }
  await runIngestTask(svc, 'tick', { now: () => 1000, budgetMs: 500, maxOps: 7 })
  await runIngestTask(svc, 'drain', { now: () => 1000, budgetMs: 500, maxOps: 7 })
  assert.deepEqual(seen, [{ maxOps: 7, deadlineAt: 1500 }, { maxOps: 7, deadlineAt: 1500 }])
  await runIngestTask(svc, 'tick')
  assert.ok(Number.isFinite(seen[2].maxOps) && Number.isFinite(seen[2].deadlineAt))
})

test('health: sync times, repositories, gap per board, inbox, write budget - counts only, no repository names', async () => {
  const { store, svc, a } = setup()
  await runIngestTask(svc, 'nightly')
  let h = await svc.health()
  assert.deepEqual(h.repos, { total: 3, accessible: 3, scanned: 2, notScanned: 0, failed: 0, excluded: 1 })
  assert.deepEqual(h.items, {
    issues: { openOnGithub: 3, onBoard: 0, waiting: 3, removedByHuman: 0, missing: 3 },
    pullRequests: { openOnGithub: 1, onBoard: 0, waiting: 1, removedByHuman: 0, missing: 1 },
    measuredAt: NOW,
  })
  const [op] = await store.listOps()
  await store.ackOp(op.opKey, NOW)
  const rec = await store.getItem(op.project, op.content.nodeId)
  await store.putItem({ ...rec, phase: 'added', projectItemId: 'PVTI_1' }, { expectV: rec.v })
  await store.recordWrite({ at: NOW - 30 * 1000, projectKey: 'issues', itemNodeId: 'I' }); await store.recordWrite({ at: NOW - 10 * 60 * 1000, projectKey: 'issues', itemNodeId: 'I' })
  await svc.receiveWebhook(deliver('issues', issuesEvent(a, 'opened', issue(a, 7, { updated_at: iso(0) }))))
  h = await svc.health()
  assert.deepEqual([h.items.issues.onBoard, h.items.issues.missing], [1, 2])
  assert.deepEqual(h.inbox, { pending: 1, inProgress: 0, dead: 0 })
  assert.deepEqual(h.writes, { lastHour: 2, lastMinute: 1, perHour: 400, perMinute: 60 })
  assert.equal(h.runs.nightly.ok, true); assert.equal(h.runs.nightly.lastOkAt, NOW)
  assert.ok(!JSON.stringify([h.repos, h.items, h.inbox, h.writes, h.runs]).includes('hush'))
})

test('health: a sync that never ran or stopped running is an alert (the route exists, the cron does not); not while killed, and not without an App', async () => {
  const { svc, later } = setup()
  const stale = async () => (await svc.health()).alerts.filter((x) => x.code === 'sync_stale').map((x) => x.task)
  assert.deepEqual(await stale(), ['all'])
  await runIngestTask(svc, 'incremental')
  assert.deepEqual(await stale(), [])
  later(20 * 60 * 1000)
  assert.deepEqual(await stale(), ['tick'], 'the every-minute line is missing')
  await runIngestTask(svc, 'tick')
  later(2 * HOUR)
  await runIngestTask(svc, 'tick')
  assert.deepEqual(await stale(), ['incremental'])
  later(2 * HOUR)
  await runIngestTask(svc, 'tick'); await runIngestTask(svc, 'incremental')
  assert.deepEqual(await stale(), ['hourly'])
  later(40 * HOUR)
  for (const task of ['tick', 'incremental', 'hourly']) await runIngestTask(svc, task)
  assert.deepEqual(await stale(), ['nightly'])
  await svc.setKill(true)
  assert.ok(!(await svc.health()).alerts.some((x) => x.code === 'sync_stale'))
  assert.ok(!(await setup({ github: false }).svc.health()).alerts.some((x) => x.code === 'sync_stale'))
})

test('health: a failed or partial run is recorded without losing the last good time; missing board fields surface as an alert', async () => {
  const { svc, w, later } = setup({ cfg: liveCfg(), writer: {}, getRegistry: async () => ({ problems: [{ code: 'field_missing', field: 'ci' }] }) })
  await runIngestTask(svc, 'hourly')
  later(HOUR)
  w.fail = () => ({ status: 403, headers: {}, body: { message: 'suspended' } })
  await runIngestTask(svc, 'hourly').catch(() => {})
  const h = await svc.health()
  assert.deepEqual([h.items.measuredAt, h.items.issues.openOnGithub], [NOW, 3], 'a failed count does not replace the last complete one')
  const run = h.runs.hourly
  assert.deepEqual([run.ok, run.at, run.lastOkAt], [false, NOW + HOUR, NOW])
  await runIngestTask(svc, 'drain')
  const alert = (await svc.health()).alerts.find((x) => x.code === 'registry_problems')
  assert.equal(alert.problems.length, 1)
})

test('health in dry-run: planned items count as missing from the board', async () => {
  const { svc } = setup({ cfg: dryCfg() })
  await runIngestTask(svc, 'nightly')
  const h = await svc.health()
  assert.deepEqual([h.items.issues.missing, h.items.pullRequests.missing, h.mode], [3, 1, 'dry-run'])
})

test('health: the admin screen can render the real answer of the service, before and after a run', async () => {
  const { svc } = await setup()
  const text = (h) => JSON.stringify([syncState(h), alertTexts(h.alerts), headlineNumbers(h), gapRows(h), detailRows(h), runRows(h)])
  const before = text(await svc.health())
  assert.match(before, /עוד לא נמדד/)
  await svc.reconcile({ mode: 'nightly' })
  const after = text(await svc.health())
  assert.doesNotMatch(before + after, /undefined|NaN|null/)
  assert.doesNotMatch(gapRows(await svc.health())[0].issues, /עוד לא/)
})
