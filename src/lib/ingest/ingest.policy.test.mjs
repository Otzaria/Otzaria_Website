import test from 'node:test'
import assert from 'node:assert/strict'
import { loadIngestConfig, isEventDisabled, IngestConfigError, HARD_LIMITS } from './config.js'
import { classifySource } from './source.js'
import { normalizeItem, normalizeRepo } from './items.js'
import { reconcileRegistry, applyRepositoryEvent, repoDecision } from './repos.js'
import { planItem, statusFor, intakeDecision } from './planner.js'
import { audit, redact } from './audit.js'
import { createMemoryStore } from './store.memory.js'
import { repo, issue, pull, user, iso, NOW, splitCfg, singleCfg, dryCfg, liveCfg } from './testFixtures.js'

const rec = (name, over = {}) => ({ ...normalizeRepo(repo(name)), previousNames: [], state: 'active', archived: false, ...over })

test('config: dry-run is the default; writes need ENABLED=true AND DRY_RUN=false', () => {
  assert.equal(loadIngestConfig({}).dryRun, true)
  assert.equal(loadIngestConfig({ OTZ_INGEST_ENABLED: 'true' }).dryRun, true)
  assert.equal(loadIngestConfig({ OTZ_INGEST_DRY_RUN: 'false' }).dryRun, true)
  assert.equal(loadIngestConfig({ OTZ_INGEST_ENABLED: 'true', OTZ_INGEST_DRY_RUN: '0' }).dryRun, true)
  const live = loadIngestConfig({ OTZ_INGEST_ENABLED: 'true', OTZ_INGEST_DRY_RUN: 'false' })
  assert.equal(live.dryRun, false)
  assert.equal(live.writesAllowed, true)
})

test('config: kill switch, event disable, limits clamped to GitHub hard limits, bad values throw', () => {
  assert.equal(isEventDisabled(loadIngestConfig({ OTZ_INGEST_DISABLE: 'all' }), 'issues', 'opened'), true)
  const c = loadIngestConfig({ OTZ_INGEST_DISABLE: 'issues.closed, repository' })
  assert.equal(isEventDisabled(c, 'issues', 'closed'), true)
  assert.equal(isEventDisabled(c, 'issues', 'opened'), false)
  assert.equal(isEventDisabled(c, 'repository', 'renamed'), true)
  assert.equal(loadIngestConfig({}).limits.writesPerHour, 400)
  assert.throws(() => loadIngestConfig({ OTZ_INGEST_WRITES_PER_HOUR: '501' }), (e) => e instanceof IngestConfigError && e.code === 'number_out_of_range')
  assert.throws(() => loadIngestConfig({ OTZ_INGEST_SPACING_MS: '500' }), IngestConfigError)
  assert.throws(() => loadIngestConfig({ OTZ_INGEST_WRITES_PER_MINUTE: 'abc' }), IngestConfigError)
  assert.equal(HARD_LIMITS.writesPerHour, 500)
})

test('config: no label is excluded by default (auto-report is ingested); OTZ_INGEST_EXCLUDE_LABELS still excludes', () => {
  assert.deepEqual([...loadIngestConfig({}).excludeLabels], [])
  assert.deepEqual([...loadIngestConfig({ OTZ_INGEST_EXCLUDE_LABELS: '' }).excludeLabels], [])
  assert.deepEqual([...loadIngestConfig({ OTZ_INGEST_EXCLUDE_LABELS: 'Auto-Report, wontfix' }).excludeLabels], ['auto-report', 'wontfix'])
})

test('source: human / automation / agent / unknown', () => {
  assert.equal(classifySource({ author: { login: 'alice', type: 'User' } }).key, 'human')
  assert.equal(classifySource({ author: { login: 'dependabot[bot]', type: 'Bot' } }).key, 'automation')
  assert.equal(classifySource({ author: { login: 'alice', type: 'User' }, headRef: 'dependabot/npm/x' }).key, 'automation')
  assert.equal(classifySource({ author: { login: 'Copilot', type: 'Bot' } }).key, 'agent')
  assert.equal(classifySource({ author: { login: 'alice', type: 'User' }, headRef: 'claude/fix-bug' }).key, 'agent', 'human opening an agent branch is still agent work')
  assert.equal(classifySource({ author: null }).key, 'unknown')
  assert.equal(classifySource({ author: { login: 'ghost', type: 'User' } }).key, 'unknown')
  assert.equal(classifySource({ author: { login: 'otzaria-bot[bot]', type: 'Bot' }, labels: ['from-app'] }).key, 'human', 'relayed user report')
})

test('source: an auto-report is automation whoever posted it (bot, relay, a person\'s token, deleted account, agent text in the log), so `-מקור:אוטומציה` hides it', () => {
  const labels = ['from-app', 'crash', 'platform:windows', 'auto-report'] // issueLabels() של app-reports לדיווח אוטומטי
  for (const x of [
    { author: { login: 'otzaria-bot[bot]', type: 'Bot' }, labels },
    { author: { login: 'some-maintainer', type: 'User' }, labels },
    { author: null, labels: ['Auto-Report'] },
    { author: { login: 'some-maintainer', type: 'User' }, labels, body: 'log: Created by Cursor' },
  ]) assert.equal(classifySource(x).key, 'automation', JSON.stringify(x))
  assert.equal(classifySource({ author: { login: 'some-maintainer', type: 'User' }, labels: ['from-app', 'crash'] }).key, 'human', 'a report a person sent is still human')
})

test('intake: auto-report is ingested by default as מקור=אוטומציה and flagged hidden; the exclude list still blocks it', () => {
  const r = repo('otzaria')
  const rep = mk('issue', issue(r, 8, { labels: [{ name: 'from-app' }, { name: 'auto-report' }] }))
  const p = planItem({ ...ctx(), item: rep })
  assert.equal(p.action, 'add')
  assert.equal(p.ops[0].project, 'issues')
  assert.equal(p.ops[0].fields.source.optionName, 'אוטומציה')
  assert.equal(p.record.hidden, true)
  const off = planItem({ ...ctx({ cfg: dryCfg({ OTZ_INGEST_EXCLUDE_LABELS: 'auto-report' }) }), item: rep })
  assert.deepEqual([off.action, off.reason], ['skip', 'excluded_label:auto-report'])
})

test('items: identity is the node id; PR from an external fork is cross-repository; no title or body is kept', () => {
  const r = repo('otzaria')
  const p = pull(r, 5, { title: 'secret title', body: 'secret body', head: { ref: 'patch-1', repo: { node_id: 'R_kgDOexternal' } } })
  const it = normalizeItem('pr', p)
  assert.equal(it.nodeId, p.node_id)
  assert.equal(it.key, 'otzaria#5')
  assert.equal(it.isCrossRepository, true)
  assert.ok(!JSON.stringify(it).includes('secret'))
  const gone = normalizeItem('pr', pull(r, 6, { head: { ref: 'x', repo: null } }))
  assert.equal(gone.isCrossRepository, true, 'deleted head repo')
  assert.throws(() => normalizeItem('issue', { ...issue(r, 1), node_id: 'PR_kwDOwrong' }, r), /wrong_id_kind/)
  assert.equal(normalizeItem('pr', pull(r, 7, { merged_at: iso(-1), state: 'closed' })).merged, true)
})

test('same number in two repos stays two identities (repo-qualified)', () => {
  const a = normalizeItem('issue', issue(repo('alpha'), 12), repo('alpha'))
  const b = normalizeItem('issue', issue(repo('beta'), 12), repo('beta'))
  assert.notEqual(a.nodeId, b.nodeId)
  assert.notEqual(a.repoNodeId, b.repoNodeId)
  assert.deepEqual([a.key, b.key], ['alpha#12', 'beta#12'])
})

test('registry: new repo, rename keeps the id, archive, unarchive, visibility', () => {
  const t = { deletedAfterMissingRuns: 3, deletedAfterMissingMs: 86400000 }
  const o = { now: NOW, complete: true, org: 'Otzaria', thresholds: t }
  let { records, changes } = reconcileRegistry([], [normalizeRepo(repo('a')), normalizeRepo(repo('b'))], o)
  assert.deepEqual(changes.map((c) => c.type), ['new', 'new'])
  const renamed = normalizeRepo({ ...repo('a'), name: 'a2', full_name: 'Otzaria/a2' })
  renamed.nodeId = records[0].nodeId
  ;({ records, changes } = reconcileRegistry(records, [renamed, normalizeRepo(repo('b', { archived: true, private: true }))], o))
  assert.deepEqual(changes.map((c) => c.type).sort(), ['archived', 'renamed', 'visibility_changed'])
  const a = records.find((r) => r.nodeId === renamed.nodeId)
  assert.equal(a.fullName, 'Otzaria/a2')
  assert.deepEqual(a.previousNames, ['Otzaria/a'])
  const b = records.find((r) => r.name === 'b')
  assert.equal(b.state, 'archived')
  ;({ changes } = reconcileRegistry(records, [renamed, normalizeRepo(repo('b'))], o))
  assert.ok(changes.some((c) => c.type === 'unarchived'))
})

test('registry: missing repo -> inaccessible, deleted only after repeated runs; transfer out; partial listing decides nothing', () => {
  const t = { deletedAfterMissingRuns: 3, deletedAfterMissingMs: 86400000 }
  const base = { org: 'Otzaria', thresholds: t }
  let { records } = reconcileRegistry([], [normalizeRepo(repo('a'))], { ...base, now: NOW, complete: true })
  let r = reconcileRegistry(records, [], { ...base, now: NOW + 1000, complete: false })
  assert.deepEqual(r.changes, [], 'incomplete listing: no conclusions')
  assert.equal(r.records[0].state, 'active')
  r = reconcileRegistry(records, [], { ...base, now: NOW + 1000, complete: true, probes: { [records[0].nodeId]: { status: 404 } } })
  assert.equal(r.records[0].state, 'inaccessible')
  assert.equal(r.changes[0].reason, 'not_found')
  r = reconcileRegistry(r.records, [], { ...base, now: NOW + 2000, complete: true, probes: { [records[0].nodeId]: { status: 404 } } })
  r = reconcileRegistry(r.records, [], { ...base, now: NOW + 3000, complete: true, probes: { [records[0].nodeId]: { status: 404 } } })
  assert.equal(r.records[0].state, 'inaccessible', '3 runs but less than 24h')
  r = reconcileRegistry(r.records, [], { ...base, now: NOW + 2 * 86400000, complete: true, probes: { [records[0].nodeId]: { status: 404 } } })
  assert.equal(r.records[0].state, 'deleted')
  const out = reconcileRegistry(records, [], { ...base, now: NOW, complete: true, probes: { [records[0].nodeId]: { status: 200, ownerLogin: 'SomeoneElse' } } })
  assert.equal(out.records[0].reason, 'transferred_out')
})

test('registry events: renamed / archived / deleted / transferred out', () => {
  const r0 = rec('a')
  const nr = normalizeRepo({ ...repo('a'), name: 'a-new', full_name: 'Otzaria/a-new' })
  nr.nodeId = r0.nodeId
  let x = applyRepositoryEvent(r0, 'renamed', nr, { now: NOW, org: 'Otzaria', changes: { repository: { name: { from: 'a' } } } })
  assert.equal(x.record.fullName, 'Otzaria/a-new')
  assert.ok(x.record.previousNames.includes('Otzaria/a'))
  assert.equal(applyRepositoryEvent(r0, 'archived', normalizeRepo(repo('a')), { now: NOW, org: 'Otzaria' }).record.state, 'archived')
  assert.equal(applyRepositoryEvent(r0, 'deleted', normalizeRepo(repo('a')), { now: NOW, org: 'Otzaria' }).record.state, 'deleted')
  x = applyRepositoryEvent(r0, 'transferred', normalizeRepo(repo('a', { owner: { login: 'Other' }, full_name: 'Other/a' })), { now: NOW, org: 'Otzaria' })
  assert.equal(x.record.state, 'inaccessible')
})

test('repoDecision: archived, deleted, inaccessible, deny, allow, fork included', () => {
  const cfg = dryCfg()
  assert.equal(repoDecision(rec('a'), cfg).include, true)
  assert.equal(repoDecision(rec('a', { state: 'archived', archived: true }), cfg).reason, 'repo_archived')
  assert.equal(repoDecision(rec('a', { state: 'deleted' }), cfg).reason, 'repo_deleted')
  assert.equal(repoDecision(rec('a', { state: 'inaccessible' }), cfg).reason, 'repo_inaccessible')
  assert.equal(repoDecision(rec('a'), dryCfg({ OTZ_INGEST_REPOS_DENY: 'A' })).reason, 'repo_denied')
  assert.equal(repoDecision(rec('a'), dryCfg({ OTZ_INGEST_REPOS_ALLOW: 'b' })).reason, 'repo_not_in_allowlist')
  const fork = rec('flutter', { fork: true })
  assert.equal(repoDecision(fork, cfg).include, true, 'forks are covered like any repo (TASK-phase7 §15); see repoPolicy.test.mjs')
})

const ctx = (over = {}) => ({ repoRec: rec('otzaria'), projectsCfg: splitCfg(), cfg: dryCfg(), now: NOW, tracked: null, ...over })
const mk = (kind, raw, r = repo('otzaria')) => normalizeItem(kind, raw, r)

test('intake: external-fork PR into an active repo is ingested whatever the head location', () => {
  const r = repo('otzaria')
  for (const head of [{ ref: 'patch-1', repo: { node_id: 'R_kgDOexternal' } }, { ref: 'x', repo: null }, { ref: 'x', repo: { node_id: r.node_id } }]) {
    const p = planItem({ ...ctx(), item: mk('pr', pull(r, 1, { head })) })
    assert.equal(p.action, 'add', JSON.stringify(head))
  }
})

test('intake: bot and agent PRs are ingested with a source field (not excluded)', () => {
  const r = repo('otzaria')
  const bot = planItem({ ...ctx(), item: mk('pr', pull(r, 2, { user: user('dependabot[bot]', 'Bot'), head: { ref: 'dependabot/x', repo: null } })) })
  assert.equal(bot.action, 'add')
  assert.equal(bot.ops[0].fields.source.optionName, 'אוטומציה')
  const agent = planItem({ ...ctx(), item: mk('pr', pull(r, 3, { user: user('alice'), head: { ref: 'codex/x', repo: { node_id: r.node_id } } })) })
  assert.equal(agent.ops[0].fields.source.optionName, 'סוכן')
  const unk = planItem({ ...ctx(), item: mk('issue', issue(r, 4, { user: null })) })
  assert.equal(unk.ops[0].fields.source.optionName, 'לא ידוע')
})

test('intake: closed items - automation skipped, human inside window ingested, outside window skipped; label exclusion; tombstone', () => {
  const r = repo('otzaria')
  const closedBot = mk('pr', pull(r, 5, { state: 'closed', closed_at: iso(-2), user: user('renovate[bot]', 'Bot') }))
  assert.equal(planItem({ ...ctx(), item: closedBot }).reason, 'closed_automation')
  const closedHuman = mk('pr', pull(r, 6, { state: 'closed', closed_at: iso(-5), updated_at: iso(-5), merged_at: iso(-5) }))
  const p = planItem({ ...ctx(), item: closedHuman })
  assert.equal(p.action, 'add')
  assert.equal(p.ops[0].fields.status.optionName, 'מוזג')
  const old = mk('issue', issue(r, 7, { state: 'closed', closed_at: iso(-60), updated_at: iso(-60) }))
  assert.equal(planItem({ ...ctx(), item: old }).reason, 'closed_outside_window')
  const rep = mk('issue', issue(r, 8, { labels: [{ name: 'wontfix' }] }))
  assert.equal(planItem({ ...ctx({ cfg: dryCfg({ OTZ_INGEST_EXCLUDE_LABELS: 'wontfix' }) }), item: rep }).reason, 'excluded_label:wontfix')
  assert.equal(planItem({ ...ctx(), item: rep }).action, 'add')
  assert.equal(planItem({ ...ctx(), item: mk('issue', issue(r, 9)), tombstone: { until: NOW + 1 } }).reason, 'removed_by_human')
  assert.equal(intakeDecision(mk('issue', issue(r, 10)), rec('otzaria', { state: 'archived', archived: true }), { cfg: dryCfg(), now: NOW }).reason, 'repo_archived')
})

test('routing: issue goes to the Issues project, PR to the PR project, never mixed (split); single mode keeps one project', () => {
  const r = repo('otzaria')
  const i = planItem({ ...ctx(), item: mk('issue', issue(r, 1)) })
  const p = planItem({ ...ctx(), item: mk('pr', pull(r, 2)) })
  assert.equal(i.ops[0].project, 'issues')
  assert.equal(p.ops[0].project, 'pullRequests')
  assert.equal(i.record.projectKey, 'issues')
  assert.equal(p.record.projectKey, 'pullRequests')
  assert.ok(i.ops[0].opKey.includes(':issues:') && p.ops[0].opKey.includes(':pullRequests:'))
  assert.ok(!('author' in i.ops[0].fields) && 'author' in p.ops[0].fields, 'PR-only fields only on PRs')
  const single = planItem({ ...ctx({ projectsCfg: singleCfg() }), item: mk('pr', pull(r, 3)) })
  assert.equal(single.ops[0].project, 'issues', 'single mode resolves PRs to the one project')
})

test('status: initial values per kind and state', () => {
  const r = repo('otzaria')
  assert.equal(statusFor(mk('issue', issue(r, 1))), 'ממתין לסיווג')
  assert.equal(statusFor(mk('issue', issue(r, 2, { state: 'closed' }))), null)
  assert.equal(statusFor(mk('pr', pull(r, 3, { draft: true }))), 'בעבודה')
  assert.equal(statusFor(mk('pr', pull(r, 4))), 'בסקירה')
  assert.equal(statusFor(mk('pr', pull(r, 5, { state: 'closed' }))), 'נסגר')
})

test('reopen resets status unless a human set it; stale (older) event never moves state back', () => {
  const r = repo('otzaria')
  const raw = pull(r, 1, { state: 'closed', closed_at: iso(-1), merged_at: null, updated_at: iso(-1) })
  const closed = mk('pr', raw)
  const add = planItem({ ...ctx(), item: closed })
  const tracked = { ...add.record, phase: 'added', v: 1 }
  const reopened = mk('pr', { ...raw, state: 'open', closed_at: null, updated_at: iso(-0.5) })
  const up = planItem({ ...ctx(), item: reopened, tracked })
  assert.equal(up.reason, 'reopened')
  assert.equal(up.ops[0].type, 'set_fields')
  assert.equal(up.ops[0].fields.status.optionName, 'בסקירה')
  const human = planItem({ ...ctx(), item: reopened, tracked: { ...tracked, statusBy: 'human' } })
  assert.ok(!human.ops.length || !('status' in human.ops[0].fields), 'human status wins')
  const stale = planItem({ ...ctx(), item: closed, tracked: { ...up.record, phase: 'added' } })
  assert.equal(stale.reason, 'stale_event')
  assert.equal(stale.ops.length, 0)
})

test('audit: secrets and tokens are redacted, long text truncated', async () => {
  const s = createMemoryStore()
  await audit(s, NOW, {
    event: 'x', token: 'abc', Authorization: 'Bearer zzz', note: 'ghp_abcdefghijklmnopqrstuvwxyz0123456789', sig: 'sha256=' + 'a'.repeat(64),
    nested: { private_key: 'k', ok: 'fine', jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghij' }, long: 'x'.repeat(1000),
  })
  const [e] = await s.listAudit({ limit: 1 })
  const text = JSON.stringify(e)
  for (const bad of ['abc"', 'Bearer', 'ghp_', 'sha256=', 'eyJh', '"k"']) assert.ok(!text.includes(bad), `leaked ${bad}`)
  assert.equal(e.nested.ok, 'fine')
  assert.ok(e.long.length < 400)
  assert.equal(redact({ a: [{ password: 'p' }] }).a[0].password, '[REDACTED]')
  void liveCfg
})

test('issue progress: duplicate event before write is not human drift; stale intent is withdrawn', () => {
  const item = mk('issue', issue(repo('otzaria'), 91))
  const tracked = { ...planItem({ ...ctx(), item }).record, phase: 'added', v: 1 }
  const make = (record, current, desired) => planItem({ ...ctx(), item, tracked: record,
    enrichment: { issueProgress: { onBoard: true, current, desired } } })
  const triage = 'ממתין לסיווג', review = 'בסקירה'
  const scheduled = make(tracked, triage, review)
  assert.equal(scheduled.ops[0].fields.status.progressExpected, triage)
  const duplicate = make(scheduled.record, triage, review)
  assert.equal(duplicate.record.statusBy, 'ingest')
  assert.equal(duplicate.ops.length, 0)
  assert.deepEqual(duplicate.record.fields.status, scheduled.record.fields.status)
  const cancelled = make(duplicate.record, triage, triage)
  assert.deepEqual(cancelled.record.fields.status, { optionName: triage })
  assert.equal(cancelled.ops.length, 0)
  const completed = make(duplicate.record, review, review)
  assert.deepEqual(completed.record.fields.status, { optionName: review })
  assert.equal(completed.record.statusBy, 'ingest')
  const human = make(duplicate.record, 'ממתין למידע', review)
  assert.equal(human.record.statusBy, 'human')
  assert.deepEqual(human.record.fields.status, { optionName: 'ממתין למידע' })
  assert.equal(human.ops.length, 0)
})
