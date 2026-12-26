/**
 * חיבור ראיית הפיילוט לכל מסלולי ההעברה (TASK §21): התצוגה המקדימה של /api/developers/transfer, האימות שרושם את הראיה,
 * והפעולה approve-transfer של /api/developers/actions (גם דרך האוטומציה). דגלי סביבה לבדם — כולל שלושתם — אינם פותחים
 * העברת דיווח אמיתי; "נפרס" לבדו בוודאי לא. GitHub ומסד מדומים. הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryStore } from '../automation/store.js'
import { handleTransferOperation } from './handler.js'
import { handleDevhubAction } from '../../devhubActions/handler.js'
import { ACTION_IDS } from '../../devhubActions/definitions.js'
import { actionFlagName } from '../../devhubActions/flags.js'
import { loadPilotEvidence } from './pilotEvidence.js'

const ALL_THREE = { DEVELOPER_HUB_TRANSFER_FIX_DEPLOYED: '1', DEVELOPER_HUB_TRANSFER_FIX_VERIFIED: '1', DEVELOPER_HUB_TRANSFER_REAL_REPORTS: '1' }
const TRANSFER_ENV = { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_TRANSFER_ENABLED: '1', NEXTAUTH_URL: 'https://otzaria.org' }
const PILOT_ENV = { ...TRANSFER_ENV, DEVELOPER_HUB_TRANSFER_TEST_REPOS: 'xfer-a,xfer-b' }
const req = () => new Request('https://otzaria.org/api/developers/transfer', { method: 'POST', headers: { origin: 'https://otzaria.org', 'sec-fetch-site': 'same-origin' } })

const issue = (repo, o = {}) => ({
  repo, number: 5, nodeId: 'I_5', databaseId: 5, title: 't', body: 'b', url: `https://github.com/Otzaria/${repo}/issues/5`, state: 'open', stateReason: null, visibility: 'public',
  archived: false, labels: ['bug'], assignees: ['dev-a'], milestone: null, issueType: null, commentsCount: 2, projectItems: [], linkedPrs: [], ...o,
})
const fakeTransferGithub = (issues) => ({
  async loadIssueFacts(repo) { return issues[repo] ?? issue(repo) },
  async loadRepoFacts(repo) { return { repo, found: true, archived: false, issuesEnabled: true, visibility: 'public', labels: ['bug', 'from-app'], milestones: [], issueTypes: [], assignableLogins: ['dev-a'] } },
  async permission() { return 'write' },
  async resolveIssueLocation() { return { repo: 'xfer-b', number: 9, nodeId: 'I_5' } },
})
const VERIFIED_REPORTS = {
  byLocation: async () => ({ reportId: 'rep-1', history: [] }),
  verificationData: async () => ({
    before: { reportId: 'rep-1', historyLength: 0, filesCount: 1, contactLogCount: 1, contentHash: 'h', status: 'open' },
    report: { reportId: 'rep-1', repo: 'xfer-b', number: 9, nodeId: 'I_5', history: [{ repo: 'xfer-a', number: 5 }], filesCount: 1, contactLogCount: 1, contentHash: 'h', status: 'open' },
    notifications: [], bystander: null,
  }),
}
const tdeps = (o = {}) => ({
  env: o.env, getSession: async () => ({ user: { id: 'u1' } }), loadUser: async () => ({ role: 'developer' }), getIdentity: async () => ({ login: 'dev-a' }),
  github: o.github, store: o.store, reports: o.reports ?? VERIFIED_REPORTS, logger: { info() {}, warn() {} },
})
const REPORT_ISSUES = { 'xfer-a': issue('xfer-a', { labels: ['from-app', 'bug'] }), otzaria: issue('otzaria', { labels: ['from-app', 'bug'] }), 'xfer-b': issue('xfer-b', { number: 9, labels: ['from-app', 'bug'] }) }

test('תצוגה מקדימה לדיווח אמיתי: שלושת הדגלים בלי ראיית פיילוט — חסום; אחרי אימות פיילוט שנרשם — פתוח', async () => {
  const store = createMemoryStore()
  const github = fakeTransferGithub(REPORT_ISSUES)
  const real = { ...TRANSFER_ENV, ...ALL_THREE, DEVELOPER_HUB_TRANSFER_TEST_REPOS: 'xfer-a,xfer-b' }
  const before = await handleTransferOperation({ request: req(), body: { op: 'transfer-preview', repo: 'otzaria', number: 5, targetRepo: 'otzaria-library' } }, tdeps({ env: real, github, store }))
  assert.equal(before.body.preview.canProceed, false)
  assert.ok(before.body.preview.blockers.some((b) => b.code === 'pilot_evidence_missing'), JSON.stringify(before.body.preview.blockers))

  // פיילוט: תצוגה מקדימה + אימות בין מאגרי בדיקה — נרשמת ראיה
  const pilot = await handleTransferOperation({ request: req(), body: { op: 'transfer-preview', repo: 'xfer-a', number: 5, targetRepo: 'xfer-b' } }, tdeps({ env: PILOT_ENV, github, store }))
  assert.equal(pilot.body.preview.gate.mode, 'pilot')
  const verify = await handleTransferOperation({ request: req(), body: { op: 'transfer-verify', repo: 'xfer-a', number: 5, snapshotKey: pilot.body.snapshotKey } }, tdeps({ env: PILOT_ENV, github, store }))
  assert.equal(verify.body.verification.ok, true, JSON.stringify(verify.body.verification.checks.filter((c) => c.status !== 'pass')))
  assert.equal(verify.body.pilotEvidence.recorded, true)
  assert.equal((await loadPilotEvidence({ store })).reportId, 'rep-1')

  const after = await handleTransferOperation({ request: req(), body: { op: 'transfer-preview', repo: 'otzaria', number: 5, targetRepo: 'otzaria-library' } }, tdeps({ env: real, github, store }))
  assert.equal(after.body.preview.canProceed, true, JSON.stringify(after.body.preview.blockers))
  assert.equal(after.body.preview.gate.mode, 'report-real')
})

test('אימות שנכשל או שאינו על מאגרי בדיקה אינו רושם ראיה', async () => {
  const store = createMemoryStore()
  const github = fakeTransferGithub(REPORT_ISSUES)
  const pilot = await handleTransferOperation({ request: req(), body: { op: 'transfer-preview', repo: 'xfer-a', number: 5, targetRepo: 'xfer-b' } }, tdeps({ env: PILOT_ENV, github, store }))
  const unknownData = { ...VERIFIED_REPORTS, verificationData: async () => ({ ...(await VERIFIED_REPORTS.verificationData()), notifications: undefined }) }
  const verify = await handleTransferOperation({ request: req(), body: { op: 'transfer-verify', repo: 'xfer-a', number: 5, snapshotKey: pilot.body.snapshotKey } }, tdeps({ env: PILOT_ENV, github, store, reports: unknownData }))
  assert.equal(verify.body.verification.ok, false)
  assert.equal(verify.body.pilotEvidence.recorded, false)
  assert.equal(await loadPilotEvidence({ store }), null)
})

// ===== approve-transfer (/api/developers/actions, גם דרך האוטומציה) =====

const ACTIONS_ENV = { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_ACTIONS_ENABLED: '1', NEXTAUTH_URL: 'https://otzaria.org', ...Object.fromEntries(ACTION_IDS.map((id) => [actionFlagName(id), '1'])) }
const TRANSFER = { action: 'approve-transfer', repo: 'otzaria', number: 5, targetRepo: 'otzaria-library', expected: 'otzaria' }
const actionsGithub = (labels) => {
  const calls = { execute: [] }
  return {
    calls,
    async loginForId() { return 'dev-a' },
    async loadIssueState() { return { issueId: 'I_1', number: 5, repo: 'otzaria', state: 'OPEN', updatedAt: 't', labels, assignees: [], projectItemId: null, status: null, area: null, priority: null } },
    async permission() { return 'write' },
    async repositoryId() { return 'R_LIB' },
    async projectMeta() { return null },
    async execute(steps) { calls.execute.push(steps); return steps.map((s) => s.description) },
  }
}
const adeps = (env, labels, extra = {}) => ({
  env: { ...ACTIONS_ENV, ...env }, getSession: async () => ({ user: { id: 'u1' } }), loadUser: async () => ({ role: 'developer' }), getIdentity: async () => ({ id: 1 }),
  github: actionsGithub(labels), reports: { byLocation: async () => null }, logger: { info() {}, warn() {} }, ...extra,
})

test('approve-transfer: שלושת הדגלים בלי ראיית פיילוט — 409 transfer_blocked ושום כתיבה', async () => {
  const d = adeps({ ...ALL_THREE, DEVELOPER_HUB_ACTIONS_DRY_RUN: '0', GITHUB_DEVHUB_ACTIONS_TOKEN: 'w' }, ['from-app'])
  const res = await handleDevhubAction({ request: req(), body: { ...TRANSFER, idempotencyKey: 'transfer-key-0001' } }, d)
  assert.equal(res.status, 409)
  assert.equal(res.body.error, 'transfer_blocked')
  assert.deepEqual(res.body.blockers.map((b) => b.code), ['pilot_evidence_missing'])
  assert.equal(d.github.calls.execute.length, 0)
})

test('approve-transfer: דגל "נפרס" לבדו — חסום; שלושת הדגלים עם ראיה שנרשמה — מותר', async () => {
  const deployedOnly = adeps({ DEVELOPER_HUB_TRANSFER_FIX_DEPLOYED: '1' }, ['from-app'])
  const blocked = await handleDevhubAction({ request: req(), body: TRANSFER }, deployedOnly)
  assert.equal(blocked.status, 409)
  const withEvidence = adeps(ALL_THREE, ['from-app'], { transferPilot: { load: async () => ({ ok: true }) } })
  const allowed = await handleDevhubAction({ request: req(), body: TRANSFER }, withEvidence)
  assert.equal(allowed.status, 200)
  const failedLookup = adeps(ALL_THREE, ['from-app'], { transferPilot: { load: async () => { throw new Error('db down') } } })
  const closed = await handleDevhubAction({ request: req(), body: TRANSFER }, failedLookup)
  assert.equal(closed.status, 409, 'כשל בקריאת הראיה נכשל סגור')
})
