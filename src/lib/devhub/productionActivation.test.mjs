import assert from 'node:assert/strict'
import test from 'node:test'
import { isDevhubEnabled, getDevhubGithubConfig } from './flags.js'
import { devhubTabs } from './sections.js'
import { AUTOMATION_FEATURES, isAutomationDryRun, isAutomationFeatureEnabled, isEnvKilled } from './automation/flags.js'
import { isProductionWritesEnabled, isTransferDryRun, isTransferEnabled, isTransferFeatureEnabled, realWriteScope } from './transfer/flags.js'
import { evaluateTransferGate } from './transfer/gate.js'
import { ACTION_IDS } from '../devhubActions/definitions.js'
import { actionFlagName, isActionEnabled, isActionsEnabled, isDryRunForced } from '../devhubActions/flags.js'
import { isGithubLinkEnabled } from '../githubLink.js'
import { isIngestRouteEnabled } from '../ingest/flags.js'

const prod = { NODE_ENV: 'production' }
const ready = { ...prod, GITHUB_DEVHUB_TOKEN: 'read-test', GITHUB_DEVHUB_ACTIONS_TOKEN: 'write-test' }
test('a production build enables all implemented management features without individual flags', () => {
  assert.equal(isDevhubEnabled(prod), true)
  assert.deepEqual(getDevhubGithubConfig(prod).reviewRepos, [])
  assert.equal(isDevhubEnabled({ ...prod, DEVELOPER_HUB_ENABLED: '' }), true)
  assert.equal(isActionsEnabled(prod), true)
  for (const id of ACTION_IDS) assert.equal(isActionEnabled(id, prod), true, id)
  assert.equal(isActionEnabled('unknown', prod), false)
  for (const feature of AUTOMATION_FEATURES) assert.equal(isAutomationFeatureEnabled(feature, prod), true)
  assert.equal(isTransferEnabled(prod), true)
  for (const feature of ['CLONE', 'SPLIT']) assert.equal(isTransferFeatureEnabled(feature, prod), true)
  const tabs = devhubTabs({ role: 'developer' }, { actionsEnabled: isActionsEnabled(prod), takeEnabled: isAutomationFeatureEnabled('TAKE', prod), rulesEnabled: isAutomationFeatureEnabled('RULES', prod), transferEnabled: isTransferEnabled(prod) })
  for (const id of ['hub', 'issues', 'prs', 'actions', 'rules', 'free-tasks', 'queue-config', 'transfer-tools']) assert.ok(tabs.some((tab) => tab.id === id), id)
})
test('explicit opt-outs, invalid flags and emergency stops continue to work', () => {
  for (const v of ['0', 'false', 'unexpected']) {
    assert.equal(isDevhubEnabled({ ...prod, DEVELOPER_HUB_ENABLED: v }), false)
    assert.equal(isActionsEnabled({ ...prod, DEVELOPER_HUB_ACTIONS_ENABLED: v }), false)
    assert.equal(isTransferEnabled({ ...prod, DEVELOPER_HUB_TRANSFER_ENABLED: v }), false)
    assert.equal(isActionEnabled('approve-transfer', { ...prod, DEVELOPER_HUB_TRANSFER_ENABLED: v }), false)
    assert.equal(isAutomationFeatureEnabled('TAKE', { ...prod, DEVELOPER_HUB_AUTOMATION_TAKE: v }), false)
    for (const id of ACTION_IDS) assert.equal(isActionEnabled(id, { ...prod, [actionFlagName(id)]: v }), false)
  }
  assert.equal(isEnvKilled({ ...prod, DEVELOPER_HUB_AUTOMATION_KILL: '1' }), true)
  assert.equal(realWriteScope(['otzaria'], { ...ready, DEVELOPER_HUB_TRANSFER_KILL: '1' }).allowed, false)
})
test('writes default to live only with separate read and write credentials', () => {
  for (const fn of [isDryRunForced, isAutomationDryRun, isTransferDryRun]) {
    assert.equal(fn(prod), true)
    assert.equal(fn({ ...ready, GITHUB_DEVHUB_ACTIONS_TOKEN: 'read-test' }), true)
    assert.equal(fn({ ...ready, GITHUB_DEVHUB_TOKEN: '' }), true)
    assert.equal(fn(ready), false)
    assert.equal(fn({ NODE_ENV: 'test' }), true)
  }
  assert.equal(isDryRunForced({ ...ready, DEVELOPER_HUB_ACTIONS_DRY_RUN: '1' }), true)
  assert.equal(isTransferDryRun({ ...ready, DEVELOPER_HUB_ACTIONS_DRY_RUN: '1' }), true)
  assert.equal(isAutomationDryRun({ ...ready, DEVELOPER_HUB_AUTOMATION_DRY_RUN: '1' }), true)
})
test('ordinary transfers are available but pilot scope and report evidence remain binding', () => {
  assert.equal(isProductionWritesEnabled(prod), true)
  assert.equal(isProductionWritesEnabled({ ...prod, DEVELOPER_HUB_TRANSFER_TEST_REPOS: 'pilot' }), false)
  assert.equal(isProductionWritesEnabled({ ...prod, DEVELOPER_HUB_TRANSFER_PRODUCTION_WRITES: '0' }), false)
  const args = { sourceRepo: 'otzaria', targetRepo: 'Otzaria_Website', env: ready }
  assert.equal(evaluateTransferGate({ ...args, issue: { labels: [] } }).allowed, true)
  assert.equal(evaluateTransferGate({ ...args, issue: { labels: ['from-app'] } }).allowed, false)
  assert.equal(evaluateTransferGate({ ...args, issue: { reportLink: {} }, env: { ...ready, DEVELOPER_HUB_TRANSFER_FIX_DEPLOYED: '1', DEVELOPER_HUB_TRANSFER_FIX_VERIFIED: '1', DEVELOPER_HUB_TRANSFER_REAL_REPORTS: '1' } }).allowed, false)
})
test('external connections still require their own credentials and keep explicit off', () => {
  const oauth = { ...prod, GITHUB_LINK_CLIENT_ID: 'id', GITHUB_LINK_CLIENT_SECRET: 'secret', NEXTAUTH_SECRET: 'secret' }
  assert.equal(isGithubLinkEnabled(prod), false)
  assert.equal(isGithubLinkEnabled(oauth), true)
  assert.equal(isGithubLinkEnabled({ ...oauth, GITHUB_LINK_ENABLED: '0' }), false)
  assert.equal(isGithubLinkEnabled({ ...oauth, GITHUB_LINK_ENABLED: 'true ' }), false)
  const ingest = { ...prod, OTZ_INGEST_APP_ID: '1', OTZ_INGEST_INSTALLATION_ID: '2', OTZ_INGEST_APP_PRIVATE_KEY: 'PRIVATE KEY', OTZ_INGEST_WEBHOOK_SECRET: 'test-secret-12345678', CRON_SECRET: 'test' }
  assert.equal(isIngestRouteEnabled(prod), false)
  assert.equal(isIngestRouteEnabled(ingest), true)
  assert.equal(isIngestRouteEnabled({ ...ingest, CRON_SECRET: '' }), false)
  assert.equal(isIngestRouteEnabled({ ...ingest, OTZ_INGEST_WEBHOOK_SECRET: 'short,another-long-secret' }), false)
  assert.equal(isIngestRouteEnabled({ ...ingest, OTZ_INGEST_ROUTE_ENABLED: '0' }), false)
})

test('all action switches and ingest connection settings are documented in the template', async () => {
  const { readFile } = await import('node:fs/promises')
  const template = await readFile(new URL('../../../.env.example', import.meta.url), 'utf8')
  for (const key of [...ACTION_IDS.map(actionFlagName), 'OTZ_INGEST_ROUTE_ENABLED', 'OTZ_INGEST_ENABLED', 'OTZ_INGEST_DRY_RUN', 'OTZ_INGEST_APP_ID', 'OTZ_INGEST_INSTALLATION_ID', 'OTZ_INGEST_APP_PRIVATE_KEY', 'OTZ_INGEST_WEBHOOK_SECRET']) {
    assert.match(template, new RegExp('^' + key + '=', 'm'), key)
  }
})

test('remote wiki guides render on demand rather than requiring GitHub for the production build', async () => {
  const { readFile } = await import('node:fs/promises')
  const page = await readFile(new URL('../../app/docs/[slug]/page.jsx', import.meta.url), 'utf8')
  assert.match(page, /generateStaticParams\(\)\s*\{\s*return \[\];\s*\}/)
  assert.match(page, /export const dynamicParams = true/)
  assert.match(page, /export const revalidate = 1800/)
})
