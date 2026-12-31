import assert from 'node:assert/strict'
import test from 'node:test'
import { getDevhubReadConfig } from './readConfig.js'
import { createDevhubGithub } from './github.js'
import { createRepoAccess } from './visibility.js'
import { defaultDryRun } from './flags.js'
const bot = async () => 'scoped'
const getReader = () => bot
const prod = { NODE_ENV: 'production' }

test('dedicated read credential takes precedence; bot fallback is separately scoped read access', () => {
  assert.equal(getDevhubReadConfig({ ...prod, GITHUB_DEVHUB_TOKEN: 'separate' }, { getReader }).source, 'dedicated')
  const result = getDevhubReadConfig(prod, { getReader })
  assert.equal(result.token, bot)
  assert.equal(result.publicOnly, false)
  assert.equal(result.source, 'bot-read')
  assert.equal(getDevhubReadConfig({ ...prod, GITHUB_DEVHUB_USE_BOT_READ: '0' }, { getReader }).token, null)
  assert.equal(getDevhubReadConfig({ NODE_ENV: 'test' }, { getReader }).token, null)
  assert.equal(getDevhubReadConfig({ ...prod, DICTA_LIBRARY_GITHUB_TOKEN: 'old-write' }).source, 'unconfigured')
  assert.equal(defaultDryRun('0', { ...prod, GITHUB_DEVHUB_ACTIONS_TOKEN: 'write' }), true)
})
test('read provider gets resolved before every uncached read; mutations rejected before credential lookup', async () => {
  let issued = 0
  const calls = []
  const gh = createDevhubGithub({ token: async () => `scoped-${++issued}`, fetchImpl: async (url, init) => {
    calls.push({ url, auth: init.headers.Authorization, method: init.method })
    return new Response(JSON.stringify({ data: { ok: true } }), { status: 200 })
  } })
  await gh.rest('/orgs/Otzaria/repos')
  await gh.graphql('query{ok}')
  assert.throws(() => gh.graphql('mutation{updateIssue}'), /read-only/)
  assert.deepEqual(calls.map((c) => c.auth), ['Bearer scoped-1', 'Bearer scoped-2'])
})
test('App read access to private repositories requires a verified positive permission; 403 fails closed', async () => {
  const config = getDevhubReadConfig(prod, { getReader })
  const github = { rest: async () => [{ name: 'public', private: false }, { name: 'private', private: true }], restStatus: async (path) => path.includes('/authorized/') ? { status: 200, data: { permission: 'write' } } : { status: 403 } }
  for (const login of [null, 'denied', 'authorized']) {
    const access = createRepoAccess({ github, org: config.org, login })
    assert.equal(await access.canSee('public'), true)
    assert.equal(await access.canSee('private'), login === 'authorized')
  }
})
