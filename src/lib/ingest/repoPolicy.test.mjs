import test from 'node:test'
import assert from 'node:assert/strict'
import { parseRepoPolicy, ruleFor, automatedPolicyFor, inactivity, DEFAULT_REPO_POLICY, RepoPolicyError } from './repoPolicy.js'
import { repoDecision } from './repos.js'
import { normalizeRepo } from './items.js'
import { loadIngestConfig } from './config.js'
import { repo, NOW } from './testFixtures.js'

const rec = (name, over = {}) => ({ ...normalizeRepo(repo(name)), previousNames: [], state: 'active', ...over })
const cfgWith = (policy, env = {}) => loadIngestConfig({ ...env, OTZ_INGEST_REPO_POLICY: JSON.stringify(policy) })

test('default policy: nothing excluded, automated PRs ingested and hidden in views', () => {
  assert.deepEqual(Object.keys(DEFAULT_REPO_POLICY.repos), [])
  assert.deepEqual(DEFAULT_REPO_POLICY.defaults.automated, { ingest: true, hideInViews: true })
  assert.equal(parseRepoPolicy(undefined), DEFAULT_REPO_POLICY)
})

test('exclusion needs a documented reason: missing or too short is a load error, never a silent exclusion', () => {
  assert.throws(() => parseRepoPolicy({ version: 1, repos: { x: { mode: 'exclude' } } }), (e) => e instanceof RepoPolicyError && e.code === 'exclude_without_reason')
  assert.throws(() => parseRepoPolicy({ version: 1, repos: { x: { mode: 'exclude', reason: 'no' } } }), (e) => e.code === 'exclude_without_reason')
  assert.throws(() => parseRepoPolicy({ version: 1, repos: { x: { mode: 'maybe' } } }), (e) => e.code === 'bad_mode')
  assert.throws(() => parseRepoPolicy({ version: 2 }), (e) => e.code === 'bad_version')
  assert.throws(() => parseRepoPolicy('{not json'), (e) => e.code === 'bad_json')
  assert.throws(() => parseRepoPolicy({ version: 1, repos: { x: { automated: { ingest: false } } } }), (e) => e.code === 'automated_off_without_reason')
  const ok = parseRepoPolicy({ version: 1, repos: { Scratch: { mode: 'exclude', reason: 'sandbox repo, no real work items', decidedBy: 'owner', decidedAt: '2026-12-17' } } })
  assert.equal(ruleFor(ok, { name: 'scratch', fullName: 'Otzaria/scratch' }).reason, 'sandbox repo, no real work items')
})

test('a documented exclusion removes the repo from intake and reports its reason; other repos are untouched', () => {
  const cfg = cfgWith({ version: 1, repos: { scratch: { mode: 'exclude', reason: 'sandbox repo, no real work items' } } })
  const d = repoDecision(rec('scratch'), cfg)
  assert.equal(d.include, false)
  assert.equal(d.reason, 'excluded_by_policy')
  assert.equal(d.policyReason, 'sandbox repo, no real work items')
  assert.equal(repoDecision(rec('otzaria'), cfg).include, true)
})

test('forks are never excluded for being forks: private, public, active or idle - all included unless a documented rule says otherwise', () => {
  const cfg = loadIngestConfig({})
  for (const over of [{ fork: true }, { fork: true, private: true }, { fork: true, openIssuesCount: 0 }, { fork: true, pushedAt: '2020-01-01T00:00:00Z' }]) {
    const d = repoDecision(rec('flutter_inappwebview', over), cfg)
    assert.equal(d.include, true, JSON.stringify(over))
  }
  const ex = cfgWith({ version: 1, repos: { flutter_inappwebview: { mode: 'exclude', reason: 'upstream mirror owned by third party' } } })
  assert.equal(repoDecision(rec('flutter_inappwebview', { fork: true }), ex).include, false)
})

test('automated policy per repo: default ingest+hide; a repo can switch ingest off only with a reason', () => {
  const p = parseRepoPolicy({ version: 1, repos: { library: { automated: { ingest: false, reason: 'thousands of corrections PRs, tracked elsewhere' } }, web: { automated: { hideInViews: false } } } })
  assert.deepEqual(automatedPolicyFor(p, { name: 'otzaria' }), { ingest: true, hideInViews: true })
  assert.deepEqual(automatedPolicyFor(p, { name: 'library' }), { ingest: false, hideInViews: true })
  assert.deepEqual(automatedPolicyFor(p, { name: 'web' }), { ingest: true, hideInViews: false })
})

test('inactive repo detection: no push and no item activity past the threshold; never blocks intake', () => {
  const p = parseRepoPolicy({ version: 1, defaults: { inactiveAfterDays: 100 }, repos: { slow: { inactiveAfterDays: 500 } } })
  const old = new Date(NOW - 200 * 86400000).toISOString()
  assert.equal(inactivity({ name: 'a', pushedAt: old, openIssuesCount: 0 }, NOW, p).inactive, true)
  assert.deepEqual([inactivity({ name: 'a', pushedAt: old, openIssuesCount: 2 }, NOW, p).inactive, inactivity({ name: 'a', pushedAt: old, openIssuesCount: 2 }, NOW, p).hasOpenItems], [true, true], 'an old open item is not activity; reported separately')
  assert.equal(inactivity({ name: 'slow', pushedAt: old, openIssuesCount: 0 }, NOW, p).inactive, false, 'per-repo threshold')
  assert.equal(inactivity({ name: 'a', pushedAt: old, openIssuesCount: 0 }, NOW, p, new Date(NOW - 5 * 86400000).toISOString()).inactive, false, 'recent item activity')
  assert.equal(inactivity({ name: 'a', pushedAt: null }, NOW, p).known, false)
  assert.equal(repoDecision(rec('a', { pushedAt: old, openIssuesCount: 0 }), loadIngestConfig({})).include, true, 'an inactive repo is still included')
})
