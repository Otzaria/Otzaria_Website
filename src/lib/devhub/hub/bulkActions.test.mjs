import assert from 'node:assert/strict'
import test from 'node:test'
import { buildBulkRequests, runBulkRequests, BULK_LIMIT } from './bulkActions.js'
const items = [{ kind: 'issue', key: 'a#1', repo: 'a', number: 1, assignees: ['one'] }, { kind: 'issue', key: 'b#2', repo: 'b', number: 2, assignees: ['two'] }]
let seq = 0
const key = () => 'test-key-' + ++seq
test('bulk requests are individually scoped and keep separate expected values', () => {
  const requests = buildBulkRequests(items, 'assign', { login: 'new' }, key)
  assert.deepEqual(requests.map((r) => r.body.expected), [['one'], ['two']])
  assert.notEqual(requests[0].body.idempotencyKey, requests[1].body.idempotencyKey)
  assert.ok(requests.every((r) => r.body.dryRun))
  assert.throws(() => buildBulkRequests(Array(BULK_LIMIT + 1).fill(items[0]), 'assign', { login: 'new' }, key))
  assert.throws(() => buildBulkRequests([items[0], items[0]], 'assign', { login: 'new' }, key))
  assert.throws(() => buildBulkRequests(items, 'approve-transfer', {}, key))
})
test('only successful previews are executed, using the same key and expected value', async () => {
  const requests = buildBulkRequests(items, 'assign', { login: 'new' }, key)
  const sent = []
  const previews = await runBulkRequests(requests, { preview: true, send: async (body) => ({ status: body.repo === 'a' ? 200 : 403, body: body.repo === 'a' ? { ok: true, result: 'dry-run', plan: [] } : { error: 'github_permission' } }) })
  const results = await runBulkRequests(previews, { preview: false, send: async (body) => { sent.push(body); return { status: 200, body: { ok: true, result: 'done' } } } })
  assert.deepEqual(sent, [{ ...requests[0].body, dryRun: false }])
  assert.deepEqual(results.map((r) => r.result.kind), ['done', 'skipped'])
})
test('a rate limit or unknown write stops the batch without retry', async () => {
  const requests = buildBulkRequests(items, 'assign', { login: 'new' }, key)
  for (const send of [async () => ({ status: 429, body: {} }), async () => { throw new Error('network') }]) {
    const previewed = requests.map((r) => ({ ...r, result: { kind: 'plan' } }))
    const results = await runBulkRequests(previewed, { preview: false, send })
    assert.deepEqual(results.map((r) => r.result.kind), ['error', 'skipped'])
  }
})
test('a kill switch or role refusal stops the remaining items', async () => {
  const requests = buildBulkRequests(items, 'assign', { login: 'new' }, key)
  for (const [status, error] of [[404, 'not_found'], [403, 'action_disabled'], [403, 'forbidden_role'], [401, 'unauthorized']]) {
    let calls = 0
    const previewed = requests.map((r) => ({ ...r, result: { kind: 'plan' } }))
    const results = await runBulkRequests(previewed, { preview: false, send: async () => { calls++; return { status, body: { ok: false, error } } } })
    assert.equal(calls, 1)
    assert.deepEqual(results.map((r) => r.result.kind), ['error', 'skipped'])
  }
  // a per-repo permission failure is item-specific and does not stop the batch
  let calls = 0
  await runBulkRequests(requests.map((r) => ({ ...r, result: { kind: 'plan' } })), { preview: false, send: async () => { calls++; return { status: 403, body: { ok: false, error: 'github_permission' } } } })
  assert.equal(calls, 2)
})
