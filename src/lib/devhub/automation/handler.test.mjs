/**
 * שערי השרת של API האוטומציה: מתגים כבויים, CSRF, session, אימות קלט, חשבון מקושר, תפקיד לאישורים, dry-run כברירת מחדל,
 * מיפוי תוצאות לסטטוס HTTP. GitHub ו-#330 מדומים — אין רשת. הרצה: node --test src/lib/devhub/automation/handler.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryStore } from './store.js'
import { handleAutomationRequest } from './handler.js'

const ENV = { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_AUTOMATION_ENABLED: '1', DEVELOPER_HUB_AUTOMATION_TAKE: '1', DEVELOPER_HUB_AUTOMATION_DRY_RUN: '0', NEXTAUTH_URL: 'https://otzaria.org' }
const req = (headers = { origin: 'https://otzaria.org', 'sec-fetch-site': 'same-origin' }) => new Request('https://otzaria.org/api/developers/automation', { method: 'POST', headers })
const TAKE = { op: 'take', repo: 'otzaria', number: 5, clientKey: 'client-key-1' }

function deps(over = {}) {
  const state = { assignees: [], state: 'OPEN' }
  const actions = []
  return {
    state, actions,
    env: { ...ENV, ...(over.env || {}) },
    getSession: async () => ('session' in over ? over.session : { user: { id: 'u1' } }),
    loadUser: async () => ('user' in over ? over.user : { role: 'developer' }),
    getIdentity: async () => ('identity' in over ? over.identity : { login: 'dev-a' }),
    github: 'github' in over ? over.github : {
      async loadIssueState() { return { issueId: 'I_5', number: 5, repo: 'otzaria', repoOwner: 'Otzaria', state: state.state, labels: [], assignees: [...state.assignees] } },
      async permission() { return over.permission ?? 'write' },
    },
    store: over.store ?? createMemoryStore(),
    runAction: async (b) => { actions.push(b); if (!b.dryRun) state.assignees.push(b.assignee); return { status: 200, body: { ok: true, result: b.dryRun ? 'dry-run' : 'done', plan: [] } } },
    logger: { info() {}, warn() {} },
  }
}
const call = (d, body = TAKE, headers) => handleAutomationRequest({ request: req(headers), body }, d)

test('כבוי כברירת מחדל: בלי מתג ראשי / מתג TAKE / מתג האזור — 404 לפני session ו-GitHub', async () => {
  for (const env of [{ DEVELOPER_HUB_AUTOMATION_ENABLED: '' }, { DEVELOPER_HUB_AUTOMATION_TAKE: '' }, { DEVELOPER_HUB_ENABLED: '' }]) {
    const d = deps({ env })
    let touched = false
    d.getSession = async () => { touched = true }
    assert.equal((await call(d)).status, 404)
    assert.equal(touched, false)
  }
})

test('CSRF, בלי session, בלי חשבון מקושר, GitHub לא מוגדר', async () => {
  for (const headers of [{ origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }, {}]) {
    const r = await call(deps(), TAKE, headers)
    assert.deepEqual([r.status, r.body.error], [403, 'csrf_rejected'])
  }
  assert.equal((await call(deps({ session: null }))).status, 401)
  const nolink = await call(deps({ identity: null }))
  assert.deepEqual([nolink.status, nolink.body.error], [403, 'github_not_linked'])
  assert.equal((await call(deps({ github: null }))).status, 503)
})

test('אימות קלט: פעולה, מאגר, מספר, מפתח, שם משתמש והחלטה — 400 בלי פנייה ל-GitHub', async () => {
  const d = deps()
  for (const body of [{ ...TAKE, op: 'drop' }, { ...TAKE, repo: '../x' }, { ...TAKE, number: 0 }, { ...TAKE, number: '5' }, { ...TAKE, clientKey: 'x' }, { ...TAKE, assignee: 'bad name!' },
    { op: 'decide-claim', repo: 'otzaria', number: 5, claimant: 'vol', decision: 'maybe' }, { op: 'decide-claim', repo: 'otzaria', number: 5, decision: 'approve' }, null]) {
    const r = await call(d, body)
    assert.equal(r.status, 400, JSON.stringify(body))
  }
  assert.equal(d.actions.length, 0)
})

test('dry-run הוא ברירת המחדל (גם כשכל המתגים דלוקים): מחזיר תוכנית, לא משייך; dryRun:false בגוף לא מבטל את ברירת המחדל של השרת', async () => {
  const env = { DEVELOPER_HUB_AUTOMATION_DRY_RUN: undefined }
  const d = deps({ env })
  const r = await call(d, { ...TAKE, dryRun: false })
  assert.deepEqual([r.status, r.body.outcome, r.body.dryRun], [200, 'would_take', true])
  assert.deepEqual(d.state.assignees, [])
})

test('לקיחה אמיתית (dry-run כבוי בשרת): משויך ומאומת; בקשה חוזרת — already_mine; מתנדב — בקשת claim', async () => {
  const d = deps()
  const r = await call(d)
  assert.deepEqual([r.status, r.body.outcome, r.body.dryRun], [200, 'taken', false])
  assert.equal((await call(d)).body.outcome, 'already_mine')
  const vol = deps({ user: { role: 'user' } })
  const rv = await call(vol)
  assert.deepEqual([rv.status, rv.body.outcome], [200, 'requested'])
  assert.equal(vol.actions.length, 0)
})

test('ביטול claim מכבד dry-run של השרת ושל הבקשה ומשאיר את הבקשה ממתינה', async () => {
  for (const mode of ['server', 'request']) {
    const d = deps({ user: { role: 'user' } })
    assert.equal((await call(d)).body.outcome, 'requested')
    const before = await d.store.get('claims', 'I_5:dev-a:take')
    const auditBefore = await d.store.list('audit')
    if (mode === 'server') delete d.env.DEVELOPER_HUB_AUTOMATION_DRY_RUN
    const result = await call(d, { ...TAKE, op: 'cancel-claim', dryRun: mode === 'request' })
    assert.deepEqual([result.status, result.body.outcome, result.body.dryRun], [200, 'would_cancel', true])
    assert.deepEqual(await d.store.get('claims', 'I_5:dev-a:take'), before)
    assert.deepEqual(await d.store.list('audit'), auditBefore)
    assert.equal(d.actions.length, 0)
    d.env.DEVELOPER_HUB_AUTOMATION_DRY_RUN = '0'
    assert.equal((await call(d, { ...TAKE, op: 'cancel-claim' })).body.outcome, 'cancelled')
  }
})

test('מיפוי סטטוס: לא פנוי / נסגר — 409; לא נמצא — 404; אישור בלי תפקיד — 403', async () => {
  const taken = deps(); taken.state.assignees = ['bob']
  assert.deepEqual([(await call(taken)).status, (await call(taken)).body.outcome], [409, 'not_free'])
  const closed = deps(); closed.state.state = 'CLOSED'
  assert.equal((await call(closed)).status, 409)
  assert.equal((await call(deps({ github: { loadIssueState: async () => null, permission: async () => 'write' } }))).status, 404)
  const decide = { op: 'decide-claim', repo: 'otzaria', number: 5, claimant: 'vol', decision: 'approve' }
  const r = await call(deps({ user: { role: 'user' } }), decide)
  assert.deepEqual([r.status, r.body.outcome], [403, 'forbidden'])
})

test('רשימת בקשות ממתינות: רק לתפקיד מפתח/מנהל', async () => {
  const body = { op: 'pending-claims', repo: 'otzaria', number: 5 }
  assert.equal((await call(deps({ user: { role: 'user' } }), body)).status, 403)
  const ok = await call(deps(), body)
  assert.deepEqual([ok.status, ok.body.claims], [200, []])
})

test('שגיאה לא צפויה בפנים — 502 כללי, בלי הדלפת פרטי השגיאה', async () => {
  const d = deps({ github: { loadIssueState: async () => { throw new Error('token ghp_secret leaked in message') }, permission: async () => 'write' } })
  const r = await call(d)
  assert.equal(r.status, 502)
  assert.ok(!JSON.stringify(r.body).includes('ghp_secret'))
})

test('private repository visibility is checked before all claim operations read service-token state', async () => {
  for (const op of ['take', 'release', 'pending-claims', 'cancel-claim', 'decide-claim']) {
    const d = deps()
    d.canSeeRepo = async (repo, identity) => { assert.equal(repo, 'otzaria'); assert.equal(identity.login, 'dev-a'); return false }
    d.github.loadIssueState = async () => assert.fail('private issue data must not be read')
    const r = await call(d, { ...TAKE, op, claimant: 'volunteer', decision: 'approve' })
    assert.equal(r.status, 403, op)
    assert.equal(d.actions.length, 0)
  }
})

test('public task remains available to a volunteer without direct assignment permission', async () => {
  const d = deps({ user: { role: 'user' }, permission: 'read' })
  d.canSeeRepo = async () => true
  const r = await call(d)
  assert.equal(r.status, 200)
  assert.equal(r.body.outcome, 'requested')
  assert.equal(d.actions.length, 0)
})

test('הגבלת קצב: take / release / cancel-claim עוברים דרך המונה המשותף — 429 + retry-after, בלי לגעת ב-GitHub; pending-claims לא נספר', async () => {
  for (const op of ['take', 'release', 'cancel-claim']) {
    const d = deps()
    const seen = []
    d.rateLimit = async (userId) => { seen.push(userId); return { ok: false, retryAfter: 7 } }
    d.github.loadIssueState = async () => assert.fail('מעבר לתקרה אסור לקרוא מ-GitHub')
    const r = await call(d, { ...TAKE, op })
    assert.deepEqual([r.status, r.body.error, r.headers['retry-after']], [429, 'rate_limited', '7'], op)
    assert.deepEqual(seen, ['u1'])
    assert.equal(d.actions.length, 0)
  }
  const d = deps()
  let calls = 0
  d.rateLimit = async () => { calls++; return { ok: false, retryAfter: 1 } }
  assert.equal((await call(d, { ...TAKE, op: 'pending-claims' })).status, 200)
  assert.equal(calls, 0)
  const ok = deps()
  ok.rateLimit = async () => ({ ok: true })
  assert.equal((await call(ok)).status, 200)
})

test('תקרת בקשות claim ממתינות — 429 too_many_claims', async () => {
  const store = createMemoryStore()
  for (let i = 0; i < 20; i++) await store.insertIfAbsent('claims', `N${i}:dev-a:take`, { nodeId: `N${i}`, claimant: 'dev-a', kind: 'take', status: 'pending' })
  const d = deps({ user: { role: 'user' }, permission: 'read', store })
  const r = await call(d)
  assert.deepEqual([r.status, r.body.error ?? r.body.outcome], [429, 'too_many_claims'])
})
