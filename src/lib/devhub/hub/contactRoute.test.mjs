import test from 'node:test'
import assert from 'node:assert/strict'
import { handleReporterContact } from './contactRoute.js'
const env = { NODE_ENV: 'production', NEXTAUTH_URL: 'https://otzaria.org', GITHUB_DEVHUB_TOKEN: 'r', GITHUB_DEVHUB_ACTIONS_TOKEN: 'w' }
const request = new Request('https://otzaria.org/api/developers/hub/contact', { method: 'POST', headers: { origin: 'https://otzaria.org', 'sec-fetch-site': 'same-origin' } })
const input = { repo: 'new-repo', number: 3, nodeId: 'I_3', reportId: 'R1', subject: 'שאלה', message: 'תודה', idempotencyKey: 'mail-request' }
function fixture(over = {}) {
  const calls = []
  const cache = new Map()
  const deps = { env, getSession: async () => ({ user: { id: 'u' } }), loadUser: async () => ({ role: 'developer' }),
    getIdentity: async () => ({ id: 7 }),
    github: { loginForId: async () => 'dev', permission: async () => 'triage', loadIssueState: async () => ({ issueId: 'I_3', number: 3, repo: 'new-repo', repoOwner: 'Otzaria' }) },
    reports: { contactOptions: async () => [{ reportId: 'R1' }] },
    idempotency: { run: async (key, fp, fn) => { if (!cache.has(key)) cache.set(key, await fn()); return cache.get(key) } },
    rateLimit: async () => true,
    contact: async (args) => { calls.push(args); return { status: 200, body: { success: true, reporterEmail: 'hidden@example.test' } } }, ...over }
  return { deps, calls }
}
test('only exact linked report is discoverable and contact is identity-bound, with no address in the response and no duplicate sending', async () => {
  const { deps, calls } = fixture()
  const get = await handleReporterContact({ request, input, send: false }, deps)
  assert.deepEqual(get.body, { ok: true, reports: [{ reportId: 'R1' }] })
  const run = (i = input) => handleReporterContact({ request, input: i, send: true }, deps)
  assert.equal((await run({ ...input, reportId: 'R2' })).status, 404)
  assert.equal((await run()).body.result, 'done')
  assert.deepEqual((await run()).body, { ok: true, result: 'done' })
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].expectedLocation, { repo: 'Otzaria/new-repo', number: 3, nodeId: 'I_3' })
})
test('ordinary read access, stale identity, archive, dry-run, wrong role and external origin prevent sending', async () => {
  for (const change of [
    (d) => { d.github.permission = async () => 'read' },
    (d) => { d.github.loadIssueState = async () => ({ issueId: 'I_other', number: 3, repo: 'new-repo', repoOwner: 'Otzaria' }) },
    (d) => { d.github.loadIssueState = async () => ({ issueId: 'I_3', number: 3, repo: 'new-repo', repoOwner: 'Otzaria', archived: true }) },
    (d) => { d.env = { ...env, DEVELOPER_HUB_ACTIONS_DRY_RUN: '1' } },
    (d) => { d.loadUser = async () => ({ role: 'user' }) },
  ]) {
    const { deps, calls } = fixture(); change(deps)
    assert.notEqual((await handleReporterContact({ request, input, send: true }, deps)).status, 200)
    assert.equal(calls.length, 0)
  }
  const { deps, calls } = fixture()
  assert.equal((await handleReporterContact({ request: new Request(request.url, { method: 'POST', headers: { origin: 'https://other.example' } }), input, send: true }, deps)).status, 403)
  assert.equal(calls.length, 0)
})
