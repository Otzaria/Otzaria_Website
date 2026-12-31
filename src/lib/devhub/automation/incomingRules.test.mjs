import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryStore } from './store.js'
import { processIncomingIssue } from './incomingRules.js'

const env = { NODE_ENV: 'production', GITHUB_DEVHUB_TOKEN: 'read', GITHUB_DEVHUB_ACTIONS_TOKEN: 'write' }
const item = { kind: 'issue', nodeId: 'I_test', key: 'Otzaria/demo#1', number: 1, state: 'open', source: 'human', createdAt: '2026-12-29T12:00:00Z' }
const repo = { name: 'demo', fullName: 'Otzaria/demo' }
const rule = { id: 'assign-new', name: 'הקצאה', description: 'הקצאת משימה חדשה', enabled: true, dryRun: false, enabledAt: '2026-12-28T12:00:00Z', authorizedGithubId: 42, priority: 10,
  conditions: { repos: ['demo'], issueTypes: [], areas: [], sources: [], reportSources: [], labels: { any: [], all: [], none: [] } },
  actions: [{ type: 'assign', login: 'dev' }] }
const state = { issueId: 'I_test', state: 'OPEN', repo: 'demo', repoOwner: 'Otzaria', labels: [], assignees: [], status: null }
async function setup({ saved = rule, changes = {} } = {}) {
  const store = createMemoryStore()
  await store.insertIfAbsent('rules', saved.id, saved)
  const operations = []
  const deps = {
    item, repo, store, env, queues: {}, logger: { info() {}, warn() {} },
    loadState: async () => state, authorizeRule: async () => ({ login: 'maint', permissionByRepo: { demo: 'maintain' } }),
    permission: async () => 'write',
    runAction: async (body) => { operations.push(body); return { status: 200, body: { ok: true, result: 'done' } } },
    ...changes,
  }
  return { deps, operations }
}
test('opened issue: live rule with fresh authority and assignee access executes once', async () => {
  const { deps, operations } = await setup()
  assert.equal((await processIncomingIssue(deps)).outcome, 'applied')
  await processIncomingIssue(deps)
  assert.equal(operations.length, 1)
  assert.equal(operations[0].assignee, 'dev')
  assert.deepEqual(operations[0].expected, [])
})
test('no permission, no stable rule identity, existing inventory, manual assignment and dry-run do not write', async () => {
  for (const opts of [
    { changes: { authorizeRule: async () => null } },
    { saved: { ...rule, authorizedGithubId: null } },
    { saved: { ...rule, enabledAt: '2026-12-30T12:00:00Z' } },
    { changes: { permission: async () => null } },
    { changes: { loadState: async () => ({ ...state, assignees: ['human'] }) } },
    { changes: { loadState: async () => ({ ...state, issueId: 'I_other' }) } },
    { changes: { env: { ...env, DEVELOPER_HUB_AUTOMATION_DRY_RUN: '1' } } },
    { changes: { env: { ...env, DEVELOPER_HUB_AUTOMATION_KILL: '1' } } },
  ]) {
    const { deps, operations } = await setup(opts)
    await processIncomingIssue(deps)
    assert.equal(operations.length, 0)
  }
})

test('automatic comments in a non-pilot fork are authorized, identity-bound and deduplicated', async () => {
  const { deps, operations } = await setup({ saved: { ...rule, actions: [{ type: 'comment', value: 'תודה על הדיווח' }] },
    changes: { repo: { ...repo, fork: true } } })
  assert.equal((await processIncomingIssue(deps)).outcome, 'applied')
  await processIncomingIssue(deps)
  assert.equal(operations.length, 1)
  assert.equal(operations[0].action, 'add-comment')
  assert.equal(operations[0].expected, 'I_test')
  assert.equal(operations[0].kind, 'issue')
})
