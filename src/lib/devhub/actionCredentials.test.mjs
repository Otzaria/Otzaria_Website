import test from 'node:test'
import assert from 'node:assert/strict'
import { hasLiveStatusCredentials, resolveDevhubActionEnv } from './actionCredentials.js'
import { defaultDryRun } from './flags.js'
const prod = { NODE_ENV: 'production' }
const getRead = (env) => ({ org: 'Otzaria', token: env.GITHUB_DEVHUB_TOKEN || (async () => 'reader') })
const getWriter = () => async () => 'writer'
test('existing App resolves distinct scoped credentials without changing process environment', async () => {
  const env = await resolveDevhubActionEnv(prod, { getRead, getWriter })
  assert.equal(env.GITHUB_DEVHUB_TOKEN, 'reader')
  assert.equal(env.GITHUB_DEVHUB_ACTIONS_TOKEN, 'writer')
  assert.equal(defaultDryRun(null, env), false)
  assert.equal(prod.GITHUB_DEVHUB_TOKEN, undefined)
  assert.equal(defaultDryRun('1', env), true)
})
test('dedicated credentials win; equal, missing and failed scopes cannot enable writes', async () => {
  const deps = { getRead, getWriter: () => { throw new Error('must not mint') } }
  assert.equal((await resolveDevhubActionEnv({ ...prod, GITHUB_DEVHUB_TOKEN: 'r', GITHUB_DEVHUB_ACTIONS_TOKEN: 'w' }, deps)).GITHUB_DEVHUB_ACTIONS_TOKEN, 'w')
  assert.equal((await resolveDevhubActionEnv({ ...prod, GITHUB_DEVHUB_TOKEN: 'r', GITHUB_DEVHUB_ACTIONS_TOKEN: 'r' }, deps)).GITHUB_DEVHUB_ACTIONS_TOKEN, '')
  assert.equal((await resolveDevhubActionEnv({ ...prod, GITHUB_DEVHUB_USE_BOT_WRITE: '0' }, deps)).GITHUB_DEVHUB_ACTIONS_TOKEN, '')
  const env = await resolveDevhubActionEnv(prod, { getRead, getWriter: () => async () => { throw new Error('permission denied') } })
  assert.equal(defaultDryRun(null, env), true)
  assert.equal(await resolveDevhubActionEnv(prod, { allowBot: false, ...deps }), prod)
})

test('status processing honors both dry-run switches and refreshes scoped credentials for each event', async () => {
  let current = 'writer'
  const deps = { getRead, getWriter: () => async () => current }
  assert.equal(await hasLiveStatusCredentials(prod, deps), true)
  for (const key of ['DEVELOPER_HUB_AUTOMATION_DRY_RUN', 'DEVELOPER_HUB_ACTIONS_DRY_RUN']) {
    assert.equal(await hasLiveStatusCredentials({ ...prod, [key]: '1' }, deps), false)
  }
  current = 'reader'
  assert.equal(await hasLiveStatusCredentials(prod, deps), false)
  current = null
  assert.equal(await hasLiveStatusCredentials(prod, deps), false)
  current = 'new-writer'
  assert.equal(await hasLiveStatusCredentials(prod, deps), true)
})
