import test from 'node:test'
import assert from 'node:assert/strict'
import { createGithubReader, assertReadOnlyTransport, ghArgs, parseHttpResponse, createGhTransport } from './githubRead.js'
import { discoverRepos, sweep, reconcileOpenSets, reconcileIncremental, seedReconcileCursors, createOpSink, evaluateAlerts } from './sync.js'
import { createIngestService } from './service.js'
import { createMemoryStore } from './store.memory.js'
import { opWriteCount } from './planner.js'
import { repo, issue, pull, user, iso, NOW, SECRET, splitCfg, liveCfg, dryCfg } from './testFixtures.js'

const PAGE = 2
/** transport מזויף שמגיש REST של GitHub בעימוד של 2 לעמוד, ורושם כל בקשה. */
function fakeTransport(world) {
  const log = []
  const link = (path, page, total) => (page * PAGE < total ? { link: `<https://api.github.com${path.replace(/([?&])page=\d+/, `$1page=${page + 1}`)}>; rel="next"` } : {})
  const respond = (path, list) => {
    const page = Number(/[?&]page=(\d+)/.exec(path)?.[1] ?? 1)
    return { status: 200, headers: { ...link(path, page, list.length), 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': String(world.remaining ?? 4000), 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600) }, body: list.slice((page - 1) * PAGE, page * PAGE) }
  }
  return {
    log,
    async get(path) {
      log.push(path)
      if (world.fail?.(path)) return world.fail(path)
      let m
      if (path.startsWith('/orgs/Otzaria/repos')) return respond(path, world.repos)
      if ((m = /^\/repositories\/(\d+)/.exec(path))) { const r = world.gone?.[m[1]]; return r ?? { status: 404, headers: {}, body: { message: 'Not Found' } } }
      if ((m = /^\/repos\/Otzaria\/([^/]+)\/(issues|pulls)\/(\d+)$/.exec(path))) {
        const it = (world.items[m[1]] ?? []).find((x) => x.number === Number(m[3]) && (m[2] === 'pulls') === Boolean(x.base))
        return it ? { status: 200, headers: {}, body: it } : { status: 404, headers: {}, body: null }
      }
      if ((m = /^\/repos\/Otzaria\/([^/]+)\/(issues|pulls)\?(.*)$/.exec(path))) {
        if (world.noIssues?.includes(m[1]) && m[2] === 'issues') return { status: 410, headers: {}, body: { message: 'disabled' } }
        const q = new URLSearchParams(m[3]); const state = q.get('state')
        let list = (world.items[m[1]] ?? []).filter((x) => (m[2] === 'pulls') === Boolean(x.base))
        if (m[2] === 'issues') list = [...list, ...(world.prAsIssues?.[m[1]] ?? [])]
        list = list.filter((x) => state === 'all' || x.state === state)
        if (state !== 'open') list = [...list].sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
        if (q.get('since') && m[2] === 'issues') list = list.filter((x) => Date.parse(x.updated_at) >= Date.parse(q.get('since')))
        return respond(path, list)
      }
      return { status: 404, headers: {}, body: null }
    },
  }
}
const mkWorld = () => {
  const a = repo('otzaria'); const b = repo('flutter_x', { fork: true, open_issues_count: 1 }); const c = repo('forkactive', { fork: true, open_issues_count: 2 })
  const d = repo('old', { archived: true }); const e = repo('secret', { private: true })
  const items = {
    otzaria: [
      ...[1, 2, 3, 4, 5].map((n) => issue(a, n)),
      pull(a, 6, { head: { ref: 'patch-1', repo: { node_id: 'R_kgDOexternalx' }, } }),
      pull(a, 7, { user: user('dependabot[bot]', 'Bot'), head: { ref: 'dependabot/npm/x', repo: null } }),
      pull(a, 8, { user: user('carol'), head: { ref: 'codex/thing', repo: { node_id: a.node_id } } }),
      issue(a, 9, { state: 'closed', closed_at: iso(-2), updated_at: iso(-2) }),
      issue(a, 10, { labels: [{ name: 'auto-report' }] }),
      pull(a, 11, { state: 'closed', merged_at: iso(-60), closed_at: iso(-60), updated_at: iso(-60) }),
    ],
    flutter_x: [pull(b, 1, { user: user('dependabot[bot]', 'Bot'), head: { ref: 'dependabot/x', repo: null } })],
    forkactive: [pull(c, 1, { user: user('dave') }), issue(c, 2)],
    old: [issue(d, 1)],
    secret: [issue(e, 1), pull(e, 2)],
  }
  return { repos: [a, b, c, d, e], items }
}
const mkSvc = (world, { cfg = dryCfg(), store = createMemoryStore(), now = NOW } = {}) => {
  const transport = fakeTransport(world)
  const github = createGithubReader(assertReadOnlyTransport(transport), { sleep: async () => {} })
  return { store, github, transport, cfg, now, projectsCfg: splitCfg() }
}
const runSweep = async (d, extra = {}) => {
  const sink = createOpSink({ store: d.store, cfg: d.cfg, now: d.now })
  const rep = await sweep({ ...d, sink, ...extra })
  return { rep, sink }
}

test('reader: ghArgs is always an explicit GET, never carries -f/-F/--input/--method; bad paths rejected', () => {
  for (const p of ['/orgs/Otzaria/repos?type=all', '/repos/Otzaria/x/issues?state=open&page=2']) {
    const a = ghArgs(p)
    assert.deepEqual(a.slice(0, 4), ['api', '-i', '-X', 'GET'])
    assert.equal(a.filter((x) => /^-(f|F)$|^--(input|method|field|raw-field)$/.test(x)).length, 0)
  }
  assert.throws(() => ghArgs('repos/x'), /bad path/)
  assert.throws(() => ghArgs('/repos/x; rm -rf /'), /bad path/)
  const seen = []
  const t = createGhTransport({ exec: (cmd, args) => { seen.push([cmd, args]); return Buffer.from('HTTP/2.0 200 OK\r\nX-Ratelimit-Remaining: 7\r\n\r\n[]') } })
  return t.get('/orgs/Otzaria/repos').then((r) => {
    assert.equal(seen[0][0], 'gh'); assert.ok(seen[0][1].includes('GET') && !seen[0][1].includes('POST'))
    assert.equal(r.status, 200); assert.equal(r.headers['x-ratelimit-remaining'], '7'); assert.deepEqual(r.body, [])
  })
})

test('reader: parseHttpResponse, pagination, partial listing flagged incomplete, rate limit error, low quota', async () => {
  assert.deepEqual(parseHttpResponse('HTTP/2.0 404 Not Found\r\nContent-Type: x\r\n\r\n{"message":"Not Found"}'), { status: 404, headers: { 'content-type': 'x' }, body: { message: 'Not Found' } })
  const world = mkWorld()
  const t = assertReadOnlyTransport(fakeTransport(world))
  const gh = createGithubReader(t)
  const all = await gh.listOrgRepos('Otzaria')
  assert.equal(all.complete, true)
  assert.equal(all.repos.length, 5)
  assert.equal(t.counts.GET, 3, '5 repos over 3 pages')
  assert.deepEqual(Object.keys(t.counts), ['GET'])
  const failing = { ...world, fail: (p) => (p.includes('page=2') ? { status: 502, headers: {}, body: null } : null) }
  const part = await createGithubReader(fakeTransport(failing)).listOrgRepos('Otzaria')
  assert.equal(part.complete, false)
  assert.equal(part.repos.length, 2)
  const limited = createGithubReader({ get: async () => ({ status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-limit': '5000', 'retry-after': '30' }, body: { message: 'API rate limit exceeded' } }) })
  await assert.rejects(limited.listItems({ fullName: 'Otzaria/x', nodeId: 'R_1', name: 'x', private: false, fork: false, archived: false }, { kind: 'issue' }), (e) => e.code === 'RATE_LIMITED' && e.retryAfterSec === 30)
  const low = createGithubReader(fakeTransport({ ...world, remaining: 100 }))
  await low.listOrgRepos('Otzaria')
  assert.equal(low.lowQuota(), true)
})

test('reader: a long-lived progress reader resumes after the GraphQL quota resets', async () => {
  let now = NOW
  let requests = 0
  const reset = NOW + 60_000
  const reader = createGithubReader(fakeTransport(mkWorld()), {
    clock: () => now,
    gql: { async query() {
      requests += 1
      return { status: 200, body: { data: { repository: { issue: null },
        rateLimit: { remaining: now < reset ? 100 : 4500, resetAt: new Date(reset).toISOString() },
      } } }
    } },
  })
  const check = () => reader.getIssueProgress({ fullName: 'Otzaria/otzaria' }, { number: 1 }, 2)
  assert.equal(await check(), null)
  assert.equal(await check(), undefined)
  assert.equal(requests, 1)
  now = reset
  assert.equal(await check(), null)
  assert.equal(requests, 2)
})

test('sweep (open items only by default): all accessible repos, forks included like any repo, archived skipped, external-fork/bot/agent PRs ingested with source, no titles stored', async () => {
  const d = mkSvc(mkWorld())
  const { rep, sink } = await runSweep(d)
  assert.equal(rep.repos, 5)
  assert.deepEqual(rep.reposSkipped, { repo_archived: 1 })
  assert.equal(rep.partial, false)
  const planned = sink.planned
  const byProject = (p) => planned.filter((o) => o.project === p).length
  // otzaria: 5 open issues (closed issue 9 is not backfilled: initial ingest = open items only) + auto-report issue 10 (ingested, source = automation); PRs 6,7,8 open
  // flutter_x (fork): 1 PR; forkactive (fork): 1 PR + 1 issue; secret: 1 issue + 1 PR
  assert.equal(byProject('issues'), 5 + 1 + 1 + 1)
  assert.equal(byProject('pullRequests'), 3 + 1 + 1 + 1)
  assert.deepEqual(rep.skipped, {})
  assert.ok(!planned.some((o) => o.content.key === 'otzaria#11' || o.content.key === 'otzaria#9'), 'closed items are not backfilled by default')
  const prOps = planned.filter((o) => o.content.repoNodeId === d.github && false)
  void prOps
  const src = Object.fromEntries(planned.filter((o) => o.content.key.startsWith('otzaria#')).map((o) => [o.content.key, o.fields.source.optionName]))
  assert.equal(src['otzaria#10'], 'אוטומציה', 'auto-report lands as automation, so the views can hide it')
  assert.equal(src['otzaria#6'], 'אדם'); assert.equal(src['otzaria#7'], 'אוטומציה'); assert.equal(src['otzaria#8'], 'סוכן')
  assert.ok(!JSON.stringify(await d.store.listItems('issues')).includes('title'))
  assert.ok(planned.some((o) => o.content.key === 'flutter_x#1'), 'an idle fork is covered too')
  assert.equal(d.github.requests, d.transport.log.length)
  assert.ok(d.transport.log.every((p) => !p.includes('POST')))
})

test('sweep is restart-safe: interrupted by a request budget, resumed from the cursor, same result as one run, no duplicate ops', async () => {
  const world = mkWorld()
  const full = mkSvc(world, { cfg: liveCfg() })
  const f = await runSweep(full)
  const total = f.sink.counts.enqueued
  const d = mkSvc(world, { cfg: liveCfg() })
  const first = await runSweep(d, { maxRequests: 7 })
  assert.equal(first.rep.partial, true)
  assert.equal(first.rep.stoppedBy, 'max_requests')
  assert.ok(first.rep.resumeFrom)
  const d2 = { ...mkSvc(world, { cfg: liveCfg(), store: d.store }) }
  const second = await runSweep(d2, { skipDiscovery: false })
  assert.equal(second.rep.partial, false)
  assert.equal((await d.store.listOps()).length, total, 'resumed sweep ends with the same set of ops')
  assert.equal(new Set((await d.store.listOps()).map((o) => o.opKey)).size, total)
  const third = await runSweep(mkSvc(world, { cfg: liveCfg(), store: d.store }))
  assert.equal(third.rep.reposSwept, 0, 'completed repos are skipped on the next run')
  assert.equal(third.sink.counts.enqueued, 0)
})

test('sweep: one failing repo does not stop the others (partial failure), and its cursor does not advance', async () => {
  const world = { ...mkWorld(), fail: (p) => (p.startsWith('/repos/Otzaria/secret/') ? { status: 502, headers: {}, body: null } : null) }
  const d = mkSvc(world)
  const { rep } = await runSweep(d)
  assert.equal(rep.failedRepos.length, 1)
  assert.deepEqual({ repo: rep.failedRepos[0].repo, error: rep.failedRepos[0].error, attempts: rep.failedRepos[0].attempts }, { repo: 'Otzaria/secret', error: 'SERVER_ERROR', attempts: 1 })
  assert.ok(rep.reposSwept >= 2)
  assert.equal((await d.store.getCursor(`sweep:${world.repos[4].node_id}`))?.done ?? false, false)
  const ok = mkSvc({ ...world, fail: null }, { store: d.store, now: NOW + 3600 * 1000 })
  const again = await runSweep(ok)
  assert.equal(again.rep.failedRepos.length, 0)
  assert.equal((await d.store.getCursor(`sweep:${world.repos[4].node_id}`)).done, true)
})

test('sweep: rate limit stops cleanly with a resume point; low quota too; issues disabled (410) is not an error', async () => {
  const world = { ...mkWorld(), noIssues: ['otzaria'] }
  const d = mkSvc(world)
  assert.equal((await runSweep(d)).rep.failedRepos.length, 0)
  const rl = mkSvc({ ...mkWorld(), fail: (p) => (p.includes('/issues?') ? { status: 403, headers: { 'x-ratelimit-remaining': '0' }, body: { message: 'rate limit' } } : null) })
  const r = (await runSweep(rl)).rep
  assert.equal(r.partial, true); assert.equal(r.stoppedBy, 'rate_limited'); assert.ok(r.resumeFrom)
  const lq = mkSvc({ ...mkWorld(), remaining: 100 })
  const q = (await runSweep(lq)).rep
  assert.equal(q.stoppedBy, 'quota_low')
})

test('new repo detection, rename, archive, no-longer-accessible, transfer out and deletion are all handled by discovery', async () => {
  const world = mkWorld()
  const d = mkSvc(world)
  await discoverRepos({ store: d.store, github: d.github, cfg: d.cfg, now: NOW })
  const added = repo('brandnew')
  world.repos.push(added)
  const renamed = { ...world.repos[0], name: 'otzaria-renamed', full_name: 'Otzaria/otzaria-renamed' }
  world.repos[0] = renamed
  world.repos[3] = { ...world.repos[3], archived: false }
  world.repos[4] = { ...world.repos[4], archived: true }
  const gone = world.repos.splice(1, 1)[0] // flutter_x disappears
  const c2 = world.repos.splice(1, 1)[0] // forkactive transferred out
  world.gone = { [c2.id]: { status: 200, headers: {}, body: { owner: { login: 'SomeoneElse' }, full_name: 'SomeoneElse/forkactive' } } }
  const r = await discoverRepos({ store: d.store, github: d.github, cfg: d.cfg, now: NOW + 3600000 })
  const types = r.changes.map((c) => c.type).sort()
  assert.deepEqual(types, ['archived', 'inaccessible', 'inaccessible', 'new', 'renamed', 'unarchived'])
  const recs = Object.fromEntries((await d.store.listRepos()).map((x) => [x.name, x]))
  assert.equal(recs['otzaria-renamed'].nodeId, renamed.node_id, 'same node id after rename')
  assert.equal(recs.brandnew.needsSweep, true)
  assert.equal(recs[gone.name].reason, 'not_found')
  assert.equal(recs[c2.name].reason, 'transferred_out')
  // a failed listing (incomplete) must not change anything
  const bad = mkSvc({ ...world, fail: (p) => (p.includes('page=2') ? { status: 502, headers: {}, body: null } : null) }, { store: d.store })
  const before = JSON.stringify((await d.store.listRepos()).map((x) => [x.nodeId, x.state]))
  const r2 = await discoverRepos({ store: d.store, github: bad.github, cfg: d.cfg, now: NOW + 7200000 })
  assert.equal(r2.complete, false)
  assert.equal(JSON.stringify((await d.store.listRepos()).map((x) => [x.nodeId, x.state])), before)
})

test('deleted repo with many tracked items raises an alert', async () => {
  const world = mkWorld()
  const d = mkSvc(world, { cfg: liveCfg() })
  await runSweep(d)
  const victim = world.repos.splice(0, 1)[0] // otzaria disappears: 10 tracked items
  let r
  for (let i = 0; i < 3; i++) r = await discoverRepos({ store: d.store, github: d.github, cfg: d.cfg, now: NOW + (i + 1) * 30 * 3600000 })
  assert.equal((await d.store.getRepo(victim.node_id)).state, 'deleted')
  assert.equal(r.alerts[0].code, 'items_vanished')
  assert.ok(r.alerts[0].items > 5)
})

test('reconcile (hourly): finds missing and stale in both directions; transferred/removed items are not misreported', async () => {
  const world = mkWorld()
  const d = mkSvc(world, { cfg: liveCfg() })
  await runSweep(d)
  for (const rec of await d.store.listItems('issues')) await d.store.putItem({ ...rec, phase: 'added', projectItemId: 'PVTI_x' }, { expectV: rec.v })
  for (const rec of await d.store.listItems('pullRequests')) await d.store.putItem({ ...rec, phase: 'added', projectItemId: 'PVTI_y' }, { expectV: rec.v })
  for (const op of await d.store.listOps()) await d.store.ackOp(op.opKey, NOW)
  const a = world.repos[0]
  world.items.otzaria.push(issue(a, 20)) // missing on the board
  const closing = world.items.otzaria.find((x) => x.number === 1)
  closing.state = 'closed'; closing.closed_at = iso(-0.1); closing.updated_at = iso(-0.1) // stale on the board
  const dropped = world.items.otzaria.findIndex((x) => x.number === 2)
  const droppedRec = (await d.store.listItems('issues')).find((r) => r.number === 2 && r.repoNodeId === a.node_id)
  world.items.otzaria.splice(dropped, 1) // deleted at GitHub
  const out = mkSvc(world, { cfg: liveCfg(), store: d.store })
  const sink = createOpSink({ store: out.store, cfg: out.cfg, now: NOW })
  const rep = await reconcileOpenSets({ ...out, sink })
  assert.equal(rep.missing, 1)
  assert.equal(rep.stale, 2)
  assert.equal(rep.failedRepos.length, 0)
  assert.equal((await d.store.getItem('issues', droppedRec.nodeId)).phase, 'deleted')
  const ops = await d.store.listOps({ status: 'pending' })
  assert.ok(ops.some((o) => o.type === 'add_item' && o.content.key === 'otzaria#20'))
  assert.equal((await d.store.getItem('issues', closing.node_id)).state, 'closed', 'stale item refreshed from GitHub (a closed issue needs no Status write: project-sync decides)')
  assert.equal(evaluateAlerts({ report: rep, cfg: out.cfg }).length, 0)
  assert.equal(evaluateAlerts({ report: { missing: 4, stale: 2 }, cfg: out.cfg })[0].code, 'reconcile_diff')
  assert.equal(evaluateAlerts({ report: {}, cfg: out.cfg, quota: { limit: 5000, remaining: 900 } })[0].code, 'quota_low')
  assert.equal(evaluateAlerts({ report: {}, cfg: out.cfg, oldestPendingAgeMs: 31 * 60000 })[0].code, 'queue_old')
  // a second run is a no-op (idempotent)
  const again = await reconcileOpenSets({ ...out, sink: createOpSink({ store: out.store, cfg: out.cfg, now: NOW }) })
  assert.equal(again.missing, 0)
  assert.equal(again.stale, 0)
})

test('reconcile (incremental): picks up changes since the cursor and advances it to the run start', async () => {
  const world = mkWorld()
  const d = mkSvc(world, { cfg: liveCfg() })
  await runSweep(d)
  await seedReconcileCursors({ store: d.store, now: NOW })
  const a = world.repos[0]
  world.items.otzaria.push(issue(a, 30, { updated_at: iso(0.01) }))
  const later = NOW + 15 * 60000
  const sink = createOpSink({ store: d.store, cfg: d.cfg, now: later })
  const rep = await reconcileIncremental({ ...d, now: later, sink })
  assert.ok(rep.items >= 1)
  assert.ok((await d.store.listOps()).some((o) => o.content.key === 'otzaria#30'))
  assert.equal((await d.store.getCursor(`recon:${a.node_id}`)).at, later)
})

test('initial ingest volume: ~475 open items across 21 repos produce one add per item, exactly once, and a realistic write estimate', async () => {
  const repos = Array.from({ length: 21 }, (_, i) => repo(`r${i}`))
  const items = {}
  let issues = 0; let prs = 0
  repos.forEach((r, i) => {
    items[r.name] = []
    const n = i === 0 ? 120 : 17 // 120 + 20*17 = 460, plus 15 below
    for (let k = 1; k <= n; k++) { if (k % 5 === 0) { items[r.name].push(pull(r, k)); prs++ } else { items[r.name].push(issue(r, k)); issues++ } }
  })
  for (let k = 1000; k < 1015; k++) { items.r1.push(issue(repos[1], k)); issues++ }
  const d = mkSvc({ repos, items }, { cfg: liveCfg() })
  const { rep, sink } = await runSweep(d)
  assert.equal(rep.partial, false)
  assert.equal(sink.counts.enqueued, issues + prs)
  assert.equal(issues + prs, 475)
  const ops = await d.store.listOps()
  assert.equal(ops.filter((o) => o.project === 'issues').length, issues)
  assert.equal(ops.filter((o) => o.project === 'pullRequests').length, prs)
  const writes = ops.reduce((s, o) => s + opWriteCount(o), 0)
  const hours = writes / d.cfg.limits.writesPerHour
  assert.ok(writes > 475 * 2 && writes < 475 * 6, `writes ${writes}`)
  assert.ok(hours > 3 && hours < 8, `hours ${hours.toFixed(1)}`)
  const rerun = await runSweep(mkSvc({ repos, items }, { cfg: liveCfg(), store: d.store }), { force: true })
  assert.equal(rerun.sink.counts.enqueued, 0, 'forced full re-sweep adds nothing new')
  assert.equal((await d.store.listOps()).length, 475)
})

test('service: sweep + nightly reconcile through the facade in dry-run report what would be added and never enqueue', async () => {
  const world = mkWorld()
  const store = createMemoryStore()
  const github = createGithubReader(assertReadOnlyTransport(fakeTransport(world)))
  const svc = createIngestService({ store, cfg: dryCfg(), projectsCfg: splitCfg(), secret: SECRET, github, clock: () => NOW })
  const s = await svc.sweep()
  assert.ok(s.planned > 0)
  assert.equal((await store.listOps()).length, 0)
  const n = await svc.reconcile({ mode: 'nightly' })
  assert.ok(n.sweep)
  const h = await svc.health()
  assert.equal(h.mode, 'dry-run')
  assert.equal(h.queue.pending, 0)
  await svc.setKill(true)
  assert.equal((await svc.sweep()).stoppedBy, 'kill_switch')
})
