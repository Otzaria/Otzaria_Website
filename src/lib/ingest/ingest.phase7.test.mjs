/** שלב 7: שדות PR (CI, סקירה, mergeable, ממתין), מדיניות מאגרים, כשלי סריקה, כיסוי, אירועי רענון, מניפסט App. הכל offline מול GitHub מדומה. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createGithubReader, assertReadOnlyTransport, assertReadOnlyGraphql, createGhGraphqlTransport, GithubReadError } from './githubRead.js'
import { sweep, reconcileIncremental, reconcileOpenSets, createOpSink, getScanFailure, discoverRepos } from './sync.js'
import { createIngestService } from './service.js'
import { createMemoryStore } from './store.memory.js'
import { buildCoverageReport, renderCoverageMarkdown } from './coverage.js'
import { buildGithubAppManifest, validateAppPermissions, PERMISSION_TIERS } from './permissions.js'
import { loadIngestConfig } from './config.js'
import { fakeTransport, fakeGraphql, gqlNode } from './testWorld.js'
import { repo, issue, pull, user, iso, NOW, SECRET, splitCfg, liveCfg, dryCfg, deliver } from './testFixtures.js'

const HOUR = 3600 * 1000
function world() {
  const a = repo('otzaria', { open_issues_count: 4 })
  const lib = repo('lib', { open_issues_count: 1 })
  const idle = repo('oldfork', { fork: true, open_issues_count: 1, pushed_at: '2024-01-01T00:00:00Z' })
  const p1 = pull(a, 1); const p2 = pull(a, 2); const p3 = pull(a, 3, { user: user('dependabot[bot]', 'Bot'), head: { ref: 'dependabot/npm/x', repo: null } })
  const p4 = pull(a, 4, { draft: true })
  const items = { otzaria: [p1, p2, p3, p4], lib: [issue(lib, 1)], oldfork: [issue(idle, 5, { created_at: '2025-01-01T00:00:00Z', updated_at: '2025-01-02T00:00:00Z' })] }
  const signals = {
    otzaria: [
      gqlNode(p1, { closingIssuesReferences: { nodes: [{ number: 12, repository: { nameWithOwner: 'Otzaria/otzaria' } }] } }),
      gqlNode(p2, { reviewDecision: 'REVIEW_REQUIRED', latestReviews: { nodes: [] }, reviewRequests: { nodes: [{ requestedReviewer: { __typename: 'User', login: 'bob' } }] } }),
      gqlNode(p3),
      gqlNode(p4, { isDraft: true, mergeStateStatus: 'DRAFT' }),
    ],
  }
  return { repos: [a, lib, idle], items, signals, p: { p1, p2, p3, p4 }, a }
}
function mk(w, { cfg = dryCfg(), store = createMemoryStore(), now = NOW, withGql = true } = {}) {
  const transport = fakeTransport(w)
  const gql = fakeGraphql(w)
  const github = createGithubReader(assertReadOnlyTransport(transport), { gql: withGql ? assertReadOnlyGraphql(gql) : null, sleep: async () => {} })
  return { store, github, transport, gql, cfg, now, projectsCfg: splitCfg() }
}
const run = async (d, extra = {}) => { const sink = createOpSink({ store: d.store, cfg: d.cfg, now: d.now }); const rep = await sweep({ ...d, sink, ...extra }); return { rep, sink } }
const fieldsOf = (sink, key) => sink.planned.find((o) => o.content.key === key)?.fields

test('sweep fills the PR fields from GraphQL: CI, review, conflicts, waiting-on, waiting-since, linked issues, author', async () => {
  const w = world()
  const d = mk(w)
  const { sink, rep } = await run(d)
  assert.equal(rep.enrichment, 'ok')
  const f1 = fieldsOf(sink, 'otzaria#1')
  assert.equal(f1.ci.optionName, 'עבר'); assert.equal(f1.review.optionName, 'אושר'); assert.equal(f1.conflicts.optionName, 'לא')
  assert.equal(f1.waiting.optionName, 'מתחזק'); assert.equal(f1.linkedIssues.text, 'otzaria#12'); assert.equal(f1.author.text, 'alice')
  assert.match(f1.waitingSince.date, /^\d{4}-\d{2}-\d{2}$/)
  const f4 = fieldsOf(sink, 'otzaria#4')
  assert.equal(f4.waiting.optionName, 'מחבר ה-PR', 'draft waits for its author')
  const recs = await d.store.listItems('pullRequests')
  const r1 = recs.find((r) => r.key === 'otzaria#1')
  assert.equal(r1.signals.mergeReady, true)
  assert.ok(r1.signalsAt)
  assert.ok(!JSON.stringify(recs).includes('title'))
})

test('green CI alone never makes a PR a merge candidate: unreviewed green PR waits for a reviewer and is not merge-ready', async () => {
  const d = mk(world())
  const { sink } = await run(d)
  const f2 = fieldsOf(sink, 'otzaria#2')
  assert.equal(f2.ci.optionName, 'עבר')
  assert.equal(f2.review.optionName, 'נדרשת סקירה')
  assert.equal(f2.waiting.optionName, 'סוקר')
  const r2 = (await d.store.listItems('pullRequests')).find((r) => r.key === 'otzaria#2')
  assert.equal(r2.signals.mergeReady, false)
  assert.deepEqual(r2.signals.reviewRequests, ['bob'])
  assert.ok(r2.signals.mergeBlockers.includes('not_approved'))
  const ready = (await d.store.listItems('pullRequests')).filter((r) => r.signals?.mergeReady).map((r) => r.key)
  assert.ok(ready.includes('otzaria#1') && !ready.includes('otzaria#2') && !ready.includes('otzaria#4'))
})

test('no GraphQL transport: items are still ingested (REST fields only), flagged as missing signals, and the hourly reconcile fills them later', async () => {
  const w = world()
  const d = mk(w, { cfg: liveCfg(), withGql: false })
  const first = await run(d)
  assert.equal(first.rep.enrichment, 'unavailable')
  assert.equal((await d.store.listItems('pullRequests')).filter((r) => r.signalsAt).length, 0)
  const op1 = (await d.store.listOps()).find((o) => o.content.key === 'otzaria#1')
  assert.ok(op1 && !op1.fields.ci && !op1.fields.waiting, 'no CI or waiting value is invented without data')
  const d2 = mk(w, { cfg: liveCfg(), store: d.store, now: NOW + HOUR })
  const sink = createOpSink({ store: d2.store, cfg: d2.cfg, now: d2.now })
  const rec = await reconcileOpenSets({ ...d2, sink, skipDiscovery: true })
  assert.equal(rec.enriched, 4, 'all 4 PRs of otzaria were refreshed')
  const merged = (await d.store.listOps()).find((o) => o.content.key === 'otzaria#1')
  assert.equal(merged.fields.ci.optionName, 'עבר', 'the signals were merged into the pending add')
  assert.equal(merged.fields.waiting.optionName, 'מתחזק')
  assert.equal((await d.store.listItems('pullRequests')).filter((r) => r.signalsAt).length, 4)
})

test('a signal change after the item is on the board produces one set_fields with only the changed fields (CI + waiting + waiting-since), and nothing when unchanged', async () => {
  const w = world()
  const d = mk(w, { cfg: liveCfg() })
  await run(d)
  // סימון כ"בלוח": ack לכל הפעולות
  for (const op of await d.store.listOps()) { await d.store.ackOp(op.opKey, NOW); const rec = await d.store.getItem(op.project, op.content.nodeId); await d.store.putItem({ ...rec, phase: 'added', projectItemId: 'PVTI_x' }, { expectV: rec.v }) }
  const same = createOpSink({ store: d.store, cfg: d.cfg, now: NOW + HOUR })
  await reconcileOpenSets({ ...mk(w, { cfg: d.cfg, store: d.store, now: NOW + HOUR }), sink: same, skipDiscovery: true })
  assert.equal((await d.store.listOps({ status: 'pending' })).length, 0, 'unchanged signals write nothing')
  // CI של #1 נכשל
  w.signals.otzaria[0] = gqlNode(w.p.p1, { commits: { nodes: [{ commit: { oid: 'z', statusCheckRollup: { state: 'FAILURE', contexts: { totalCount: 2 } } } }] } })
  const d3 = mk(w, { cfg: d.cfg, store: d.store, now: NOW + 2 * HOUR })
  await reconcileOpenSets({ ...d3, sink: createOpSink({ store: d3.store, cfg: d3.cfg, now: d3.now }), skipDiscovery: true })
  const pending = await d.store.listOps({ status: 'pending' })
  assert.equal(pending.length, 1)
  assert.equal(pending[0].type, 'set_fields')
  assert.deepEqual(Object.keys(pending[0].fields).sort(), ['ci', 'waiting', 'waitingSince'])
  assert.equal(pending[0].fields.ci.optionName, 'נכשל'); assert.equal(pending[0].fields.waiting.optionName, 'מחבר ה-PR')
  assert.equal(pending[0].fields.waitingSince.date, new Date(NOW + 2 * HOUR).toISOString().slice(0, 10))
})

test('mergeable UNKNOWN is never written as "no conflicts": conflicts stays unknown and no waiting value is claimed from it', async () => {
  const w = world()
  w.signals.otzaria[0] = gqlNode(w.p.p1, { mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' })
  const d = mk(w)
  const { sink } = await run(d)
  const f = fieldsOf(sink, 'otzaria#1')
  assert.equal(f.conflicts.optionName, 'לא ידוע')
  assert.notEqual(f.waiting?.optionName, 'מתחזק')
  const r = (await d.store.listItems('pullRequests')).find((x) => x.key === 'otzaria#1')
  assert.equal(r.signals.mergeabilityPending, true)
})

test('graphql reader: paginates, counts queries separately from GET, is read-only, treats a repo without access as empty, surfaces rate limits', async () => {
  const w = world()
  const gqlT = assertReadOnlyGraphql(fakeGraphql(w))
  const gh = createGithubReader(assertReadOnlyTransport(fakeTransport(w)), { gql: gqlT, sleep: async () => {} })
  const R = { fullName: 'Otzaria/otzaria' }
  const m = await gh.listPrSignals(R)
  assert.equal(m.size, 4)
  assert.equal(gqlT.counts.GRAPHQL_QUERY, 2, '4 PRs over 2 pages')
  assert.equal((await gh.listPrSignals({ fullName: 'Otzaria/nope' })).size, 0)
  const one = await gh.getPrSignals(R, 2)
  assert.equal(one.nodeId, w.p.p2.node_id); assert.equal(one.signals.review, 'נדרשת סקירה')
  assert.equal(await gh.getPrSignals(R, 99), null)
  const limited = createGithubReader(assertReadOnlyTransport(fakeTransport(w)), { gql: { query: async () => ({ status: 200, headers: {}, body: { errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }] } }) }, sleep: async () => {} })
  await assert.rejects(limited.listPrSignals(R), (e) => e.code === 'RATE_LIMITED')
  await assert.rejects(createGithubReader(assertReadOnlyTransport(fakeTransport(w))).listPrSignals(R), (e) => e.code === 'NO_GRAPHQL')
  assert.throws(() => assertReadOnlyGraphql({}), /query/)
  await assert.rejects(gqlT.query('mutation { addProjectV2ItemById(input: {}) { item { id } } }', {}), (e) => e.code === 'NOT_READ_ONLY')
  const seen = []
  const t = createGhGraphqlTransport({ exec: (cmd, args) => { seen.push(args); return Buffer.from('HTTP/2.0 200 OK\r\n\r\n{"data":{}}') } })
  await t.query('query($a:String!){ x }', { a: 'v', n: 3, skip: null })
  assert.deepEqual(seen[0].slice(0, 4), ['api', 'graphql', '-i', '-f'])
  assert.ok(seen[0].includes('a=v') && seen[0].includes('-F') && seen[0].includes('n=3') && !seen[0].some((x) => String(x).startsWith('skip=')))
  await assert.rejects(t.query('mutation { x }', {}), (e) => e.code === 'NOT_READ_ONLY')
  await assert.rejects(t.query('query { x }', { 'bad name': 1 }), /bad variable name/)
})

test('transient transport failures are retried inside one request (bounded); permanent ones are not', async () => {
  let calls = 0
  const flaky = { get: async () => { calls += 1; if (calls <= 2) throw new GithubReadError('transport', 'ECONNRESET'); return { status: 200, headers: {}, body: [] } } }
  const slept = []
  const gh = createGithubReader(flaky, { sleep: async (ms) => { slept.push(ms) } })
  const r = await gh.listOrgRepos('Otzaria')
  assert.equal(r.complete, true); assert.equal(calls, 3); assert.deepEqual(slept, [1000, 2000])
  calls = -100
  const dead = createGithubReader({ get: async () => { throw new GithubReadError('transport', 'down') } }, { sleep: async () => {} })
  assert.equal((await dead.listOrgRepos('Otzaria')).complete, false)
  let forbidden = 0
  const gf = createGithubReader({ get: async () => { forbidden += 1; return { status: 403, headers: {}, body: { message: 'Resource not accessible' } } } }, { sleep: async () => {} })
  await assert.rejects(gf.listItems({ fullName: 'Otzaria/x' }, { kind: 'issue' }), (e) => e.code === 'FORBIDDEN')
  assert.equal(forbidden, 1)
})

test('failed repo scan is persisted with a backoff, skipped until due, retried when due, cleared on success (restart-safe, state in the store)', async () => {
  const w = { ...world(), fail: (p) => (p.startsWith('/repos/Otzaria/lib/') ? { status: 502, headers: {}, body: null } : null) }
  const store = createMemoryStore()
  const d = mk(w, { store })
  const first = await run(d)
  assert.equal(first.rep.failedRepos[0].repo, 'Otzaria/lib')
  const f = await getScanFailure(store, w.repos[1].node_id)
  assert.equal(f.attempts, 1); assert.equal(f.nextRetryAt, NOW + 15 * 60 * 1000)
  // תוך חלון ה-backoff: לא מנסים שוב (גם לא אחרי "אתחול": אובייקטי שירות חדשים מעל אותו אחסון)
  const soon = await run(mk(w, { store, now: NOW + 60 * 1000 }))
  assert.equal(soon.rep.reposSkipped.retry_backoff, 1); assert.equal(soon.rep.failedRepos.length, 0)
  // כשל שני: backoff כפול
  const second = await run(mk(w, { store, now: NOW + 20 * 60 * 1000 }))
  assert.equal(second.rep.failedRepos[0].attempts, 2)
  assert.equal((await getScanFailure(store, w.repos[1].node_id)).nextRetryAt, NOW + 20 * 60 * 1000 + 30 * 60 * 1000)
  // החלמה
  const ok = await run(mk({ ...w, fail: null }, { store, now: NOW + 2 * HOUR }))
  assert.equal(ok.rep.failedRepos.length, 0)
  assert.equal(await getScanFailure(store, w.repos[1].node_id), null)
  assert.equal((await store.getCursor(`sweep:${w.repos[1].node_id}`)).done, true)
})

test('REGRESSION: a repo that failed its first scan is retried by the incremental reconcile (before: it was skipped forever because it had no reconcile cursor)', async () => {
  const w = { ...world(), fail: (p) => (p.startsWith('/repos/Otzaria/lib/') ? { status: 502, headers: {}, body: null } : null) }
  const store = createMemoryStore()
  await run(mk(w, { store }))
  assert.equal((await store.listItems('issues')).filter((i) => i.key === 'lib#1').length, 0)
  const later = mk({ ...w, fail: null }, { store, now: NOW + HOUR })
  const rep = await reconcileIncremental({ ...later, sink: createOpSink({ store, cfg: later.cfg, now: later.now }) })
  assert.equal(rep.retriedScans, 1)
  assert.equal((await store.listItems('issues')).filter((i) => i.key === 'lib#1').length, 1, 'the repo was scanned and its issue ingested')
  assert.ok(await store.getCursor(`recon:${w.repos[1].node_id}`), 'incremental cursor now exists')
  assert.equal(await getScanFailure(store, w.repos[1].node_id), null)
})

test('a repo that keeps failing raises a monitoring alert after 3 attempts (health), others unaffected', async () => {
  const w = { ...world(), fail: (p) => (p.startsWith('/repos/Otzaria/lib/') ? { status: 502, headers: {}, body: null } : null) }
  const store = createMemoryStore()
  let t = NOW
  const github = createGithubReader(assertReadOnlyTransport(fakeTransport(w)), { sleep: async () => {} })
  const svc = createIngestService({ store, cfg: dryCfg(), projectsCfg: splitCfg(), secret: SECRET, github, clock: () => t })
  for (let i = 0; i < 3; i++) { await svc.sweep(); t += 7 * HOUR }
  const h = await svc.health()
  assert.equal(h.scanFailures[0].attempts, 3)
  assert.ok(h.alerts.some((a) => a.code === 'repo_scan_failing' && a.repo === 'Otzaria/lib'))
  assert.ok(!h.alerts.some((a) => a.repo === 'Otzaria/otzaria'))
})

test('initial ingest = open items only; closed backfill is opt-in via OTZ_INGEST_CLOSED_BACKFILL_DAYS', async () => {
  const w = world()
  w.items.otzaria.push(pull(w.a, 9, { state: 'closed', merged_at: iso(-3), closed_at: iso(-3), updated_at: iso(-3) }))
  w.items.lib.push(issue(w.repos[1], 2, { state: 'closed', closed_at: iso(-2), updated_at: iso(-2) }))
  const def = await run(mk(w, { store: createMemoryStore() }))
  assert.ok(!def.sink.planned.some((o) => ['otzaria#9', 'lib#2'].includes(o.content.key)))
  const bf = mk(w, { cfg: dryCfg({ OTZ_INGEST_CLOSED_BACKFILL_DAYS: '30' }) })
  const withClosed = await run(bf)
  assert.ok(withClosed.sink.planned.some((o) => o.content.key === 'otzaria#9'))
  assert.ok(withClosed.sink.planned.some((o) => o.content.key === 'lib#2'))
  assert.throws(() => loadIngestConfig({ OTZ_INGEST_CLOSED_BACKFILL_DAYS: 'x' }), /invalid_number/)
})

test('a tracked item that closes after the sync started is kept and updated (closed within the window), not dropped', async () => {
  const w = world()
  const d = mk(w)
  await run(d)
  w.items.otzaria[1] = { ...w.p.p2, state: 'closed', merged_at: iso(-0.5), closed_at: iso(-0.5), updated_at: iso(-0.5) }
  const later = mk(w, { store: d.store, now: NOW + HOUR })
  await reconcileOpenSets({ ...later, sink: createOpSink({ store: d.store, cfg: later.cfg, now: later.now }), skipDiscovery: true })
  const r = (await d.store.listItems('pullRequests')).find((x) => x.key === 'otzaria#2')
  assert.equal(r.state, 'closed'); assert.equal(r.merged, true)
  assert.equal(r.fields.status.optionName, 'מוזג')
})

test('repo policy: documented exclusion skips the repo in sweep with its reason; forks (even idle) are swept; automation policy keeps intake and flags hidden', async () => {
  const w = world()
  const policy = { version: 1, repos: { lib: { mode: 'exclude', reason: 'scratch repo for experiments' }, otzaria: { automated: { hideInViews: true } } } }
  const d = mk(w, { cfg: dryCfg({ OTZ_INGEST_REPO_POLICY: JSON.stringify(policy) }) })
  const { rep, sink } = await run(d)
  assert.equal(rep.reposSkipped.excluded_by_policy, 1)
  assert.ok(!sink.planned.some((o) => o.content.key.startsWith('lib#')))
  assert.ok(sink.planned.some((o) => o.content.key === 'oldfork#5'), 'an idle fork is covered')
  const dep = (await d.store.listItems('pullRequests')).find((x) => x.key === 'otzaria#3')
  assert.equal(dep.source, 'automation'); assert.equal(dep.hidden, true)
  assert.ok(sink.planned.some((o) => o.content.key === 'otzaria#3'), 'the automated PR is ingested (hidden only in views)')
  const off = mk(w, { cfg: dryCfg({ OTZ_INGEST_REPO_POLICY: JSON.stringify({ version: 1, repos: { otzaria: { automated: { ingest: false, reason: 'dependabot noise is tracked elsewhere' } } } }) }) })
  const r2 = await run(off)
  assert.ok(!r2.sink.planned.some((o) => o.content.key === 'otzaria#3'))
  assert.equal(r2.rep.skipped.automation_excluded_by_policy, 1)
  assert.throws(() => loadIngestConfig({ OTZ_INGEST_REPO_POLICY: JSON.stringify({ version: 1, repos: { x: { mode: 'exclude' } } }) }), /invalid_repo_policy/)
})

test('new repo detection: discovery reports a newly created repo once, includes it automatically, and the next discovery is quiet', async () => {
  const w = world()
  const store = createMemoryStore()
  await discoverRepos({ store, github: mk(w, { store }).github, cfg: dryCfg(), now: NOW })
  const extra = repo('brandnew', { open_issues_count: 0 })
  w.repos.push(extra)
  const d = await discoverRepos({ store, github: mk(w, { store }).github, cfg: dryCfg(), now: NOW + HOUR })
  assert.deepEqual(d.newRepos, ['Otzaria/brandnew'])
  assert.equal((await store.getRepo(extra.node_id)).needsSweep, true)
  assert.deepEqual((await discoverRepos({ store, github: mk(w, { store }).github, cfg: dryCfg(), now: NOW + 2 * HOUR })).newRepos, [])
})

test('coverage report: per repo and item type, with status, skipped reasons, inactive repos, failures, exclusions and merge-ready counts', async () => {
  const w = { ...world(), fail: (p) => (p.startsWith('/repos/Otzaria/lib/') ? { status: 502, headers: {}, body: null } : null) }
  w.items.otzaria.push(issue(w.a, 7, { labels: [{ name: 'auto-report' }] }))
  w.a.open_issues_count = 5 // 4 PRs + 1 issue
  const cfgDefault = mk({ ...w }, { cfg: dryCfg() })
  await run(cfgDefault)
  const def = (await buildCoverageReport({ store: cfgDefault.store, cfg: cfgDefault.cfg, projectsCfg: cfgDefault.projectsCfg, now: NOW })).repos.find((r) => r.repo === 'Otzaria/otzaria')
  assert.deepEqual([def.tracked.issues.open, def.skipped, def.hiddenAutomated, def.gap], [1, {}, 2, 0], 'default policy: the auto-report is tracked, hidden with the dependabot PR, and leaves no gap')
  const policy = { version: 1, defaults: { inactiveAfterDays: 365 }, repos: { oldfork: { mode: 'exclude', reason: 'third-party mirror, nothing to triage' } } }
  const d = mk(w, { cfg: dryCfg({ OTZ_INGEST_REPO_POLICY: JSON.stringify(policy), OTZ_INGEST_EXCLUDE_LABELS: 'auto-report' }) })
  await run(d)
  const rep = await buildCoverageReport({ store: d.store, cfg: d.cfg, projectsCfg: d.projectsCfg, now: NOW })
  const by = Object.fromEntries(rep.repos.map((r) => [r.repo, r]))
  assert.equal(by['Otzaria/otzaria'].status, 'covered')
  assert.deepEqual(by['Otzaria/otzaria'].tracked, { issues: { open: 0, closed: 0 }, pullRequests: { open: 4, closed: 0 } })
  assert.equal(by['Otzaria/otzaria'].skipped['excluded_label:auto-report'], 1)
  assert.equal(by['Otzaria/otzaria'].mergeReady, 2, 'the human PR #1 and the dependabot PR #3; not the unreviewed #2 and not the draft #4')
  assert.deepEqual(by['Otzaria/otzaria'].waitingOn, { 'מתחזק': 2, 'סוקר': 1, 'מחבר ה-PR': 1 })
  assert.equal(by['Otzaria/otzaria'].hiddenAutomated, 1)
  assert.equal(by['Otzaria/otzaria'].gap, 0, 'open on GitHub (5) = tracked PRs (4) + skipped auto-report issue (1)')
  assert.equal(by['Otzaria/lib'].status, 'failed')
  assert.equal(by['Otzaria/oldfork'].status, 'excluded'); assert.equal(by['Otzaria/oldfork'].policyReason, 'third-party mirror, nothing to triage')
  assert.deepEqual(rep.failures.map((f) => f.repo), ['Otzaria/lib'])
  assert.deepEqual(rep.excluded.map((e) => e.repo), ['Otzaria/oldfork'])
  assert.ok(rep.inactive.includes('Otzaria/oldfork'))
  assert.equal(rep.totals.tracked.pullRequests.open, 4)
  const md = renderCoverageMarkdown(rep)
  assert.match(md, /Otzaria\/otzaria/); assert.match(md, /נכשל \(1x\)/); assert.match(md, /מוחרג: excluded_by_policy/)
  assert.ok(!JSON.stringify(rep).includes('"title"'))
})

test('webhook refresh events: check_suite / pull_request_review / synchronize refresh the PR fields from GitHub; without a reader the record is flagged stale; fork check_suites without PRs are ignored', async () => {
  const w = world()
  const store = createMemoryStore()
  const d = mk(w, { store, cfg: liveCfg() })
  await run(d)
  for (const op of await store.listOps()) { await store.ackOp(op.opKey, NOW); const r = await store.getItem(op.project, op.content.nodeId); await store.putItem({ ...r, phase: 'added', projectItemId: 'PVTI_x' }, { expectV: r.v }) }
  let t = NOW
  const svc = createIngestService({ store, cfg: d.cfg, projectsCfg: d.projectsCfg, secret: SECRET, github: d.github, clock: () => t })
  const send = async (event, payload) => { const r = await svc.receiveWebhook(deliver(event, payload)); await svc.processInbox(); return r }
  w.signals.otzaria[1] = gqlNode(w.p.p2, { reviewDecision: 'APPROVED' })
  t += 5000
  const res = await send('pull_request_review', { action: 'submitted', pull_request: { number: 2, node_id: w.p.p2.node_id }, repository: w.a, review: { state: 'approved' }, sender: user('maint') })
  assert.equal(res.status, 202)
  const pend = await store.listOps({ status: 'pending' })
  assert.equal(pend.length, 1)
  assert.equal(pend[0].fields.review.optionName, 'אושר'); assert.equal(pend[0].fields.waiting.optionName, 'מתחזק')
  // check_suite עם PR: מרענן; בלי PR (fork): מתעלמים
  const noPr = await send('check_suite', { action: 'completed', check_suite: { pull_requests: [] }, repository: w.a, sender: user('github-actions[bot]', 'Bot') })
  assert.equal(noPr.body.reason, 'no_pull_request_in_checks_event')
  assert.equal((await send('check_suite', { action: 'completed', check_suite: { pull_requests: [{ number: 1 }] }, repository: w.a, sender: user('x', 'Bot') })).status, 202)
  assert.equal((await send('pull_request', { action: 'synchronize', pull_request: { number: 1, node_id: w.p.p1.node_id, base: { repo: w.a } }, repository: w.a, sender: user('alice') })).status, 202)
  // בלי reader: מסמנים stale
  const store2 = createMemoryStore()
  const d2 = mk(w, { store: store2, cfg: dryCfg() })
  await run(d2)
  const svc2 = createIngestService({ store: store2, cfg: d2.cfg, projectsCfg: d2.projectsCfg, secret: SECRET, clock: () => NOW })
  await svc2.receiveWebhook(deliver('pull_request_review', { action: 'submitted', pull_request: { number: 2, node_id: w.p.p2.node_id }, repository: w.a, sender: user('maint') }))
  await svc2.processInbox()
  assert.equal((await store2.listItems('pullRequests')).find((r) => r.key === 'otzaria#2').signalsStale, true)
  // PR שאינו במעקב: לא נוצר מרענון
  await svc2.receiveWebhook(deliver('pull_request_review', { action: 'submitted', pull_request: { number: 77, node_id: 'PR_kwDOzzz' }, repository: w.a, sender: user('maint') }))
  await svc2.processInbox()
  assert.equal((await store2.listItems('pullRequests')).length, 4)
})

test('GitHub App manifest: permissions split by stage (dry-run reads everything, Projects write only when live), webhook inactive until live, no extra permission', () => {
  const urls = { webhookUrl: 'https://example.org/api/ingest/webhook', redirectUrl: 'https://example.org/api/ingest/app-created' }
  const dry = buildGithubAppManifest(urls)
  const live = buildGithubAppManifest({ ...urls, stage: 'live' })
  assert.equal(dry.default_permissions.organization_projects, 'read'); assert.equal(live.default_permissions.organization_projects, 'write')
  assert.equal(dry.hook_attributes.active, false); assert.equal(live.hook_attributes.active, true)
  for (const m of [dry, live]) {
    const writes = Object.entries(m.default_permissions).filter(([, v]) => v === 'write').map(([k]) => k)
    assert.deepEqual(writes, m === live ? ['organization_projects'] : [])
    assert.equal(m.public, false)
    for (const k of ['issues', 'pull_requests', 'metadata']) assert.equal(m.default_permissions[k], 'read')
    assert.ok(!('contents' in m.default_permissions) && !('administration' in m.default_permissions))
  }
  assert.ok(PERMISSION_TIERS.filter((t) => t.live === 'write').length === 1)
  assert.equal(validateAppPermissions({ repository: { metadata: 'read', issues: 'read', pull_requests: 'read', checks: 'read', actions: 'read', statuses: 'read' }, organization: { projects: 'write' } }).ok, true)
  assert.equal(validateAppPermissions({ repository: { issues: 'write' } }).ok, false)
  assert.throws(() => buildGithubAppManifest({ ...urls, webhookUrl: 'http://insecure' }), /https/)
  assert.throws(() => buildGithubAppManifest({ ...urls, stage: 'prod' }), /stage/)
})
