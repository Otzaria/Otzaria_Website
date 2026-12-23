/**
 * קיומו של מאגר פרטי אינו נחשף למי שאין לו הרשאה: לא בקוד הסטטוס, לא בטקסט, לא בספירה ולא בהפניה — גם כש-GitHub נכשל.
 * הבדיקות מריצות את ה-handlers האמיתיים; GitHub מדומה, אין רשת. שמות המאגרים בדויים.
 * הרצה: node --test src/lib/devhub/privateLeaks.qa.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDevhubGithub, createTtlCache } from './github.js'
import { createRepoAccess } from './visibility.js'
import { handleHubItem } from './hub/itemRoute.js'
import { fetchItemDetails } from './hub/details.js'
import { issueNodeToWorkItem, ISSUE_NODE_FIELDS } from './hub/workItems.js'
import { handleAutomationRequest } from './automation/handler.js'
import { handleRulesRequest } from './automation/rulesApi.js'
import { createMemoryStore } from './automation/store.js'
import { handleTransferOperation } from './transfer/handler.js'
import { issueFactsFromNode } from './transfer/github.js'
import { makeIssue } from './hub/testing/fixtures.js'

const ORG = 'Otzaria'
const SECRET = 'hidden-repo'
const ORIGIN = { origin: 'https://otzaria.org', 'sec-fetch-site': 'same-origin' }
const post = (path) => new Request(`https://otzaria.org${path}`, { method: 'POST', headers: ORIGIN })
const noSecret = (value) => assert.ok(!JSON.stringify(value).includes(SECRET), `השם של המאגר הפרטי הופיע: ${JSON.stringify(value)}`)

/** GitHub ברמת ה-fetch: מאגר ציבורי אחד ופרטי אחד. permissionStatus — מה עונה בדיקת ההרשאה (לכל מאגר ולכל שם) */
function world({ permissionStatus = 404 } = {}) {
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(String(url))
    const path = new URL(url).pathname
    if (path === `/orgs/${ORG}/repos`) return Response.json([{ name: 'public-repo', private: false }, { name: SECRET, private: true }])
    if (path.endsWith('/permission')) return new Response(JSON.stringify({ message: 'x' }), { status: permissionStatus })
    return Response.json({ data: { repository: { issue: null, pullRequest: null } } })
  }
  const github = createDevhubGithub({ token: 't', fetchImpl, cache: createTtlCache(), sleep: async () => {} })
  return { calls, github, access: (login) => createRepoAccess({ github, org: ORG, login }) }
}
const getItem = (w, login, repo) => handleHubItem({ searchParams: new URLSearchParams({ kind: 'issue', repo, number: '1' }) }, {
  enabled: () => true, getContext: async () => ({ configured: true, session: { user: { id: 'u1' } }, config: { org: ORG }, github: w.github, access: w.access(login) }),
})

for (const permissionStatus of [404, 403, 500, 429]) {
  test(`קישור לפריט (GET item): מאגר פרטי ומאגר שלא קיים — אותה תשובה בדיוק ואותו מספר פניות ל-GitHub (בדיקת הרשאה שעונה ${permissionStatus})`, async () => {
    for (const login of ['stranger', null]) {
      const [a, b] = [world({ permissionStatus }), world({ permissionStatus })]
      const hidden = await getItem(a, login, SECRET)
      const missing = await getItem(b, login, 'no-such-repo')
      // resetAt / טקסט עם שעה אינם חלק מהתשובה; הסטטוס והקוד חייבים להיות זהים
      assert.deepEqual([hidden.status, hidden.body.error], [missing.status, missing.body.error], `login ${login}`)
      assert.equal(a.calls.length, b.calls.length, 'מספר הפניות שונה — אפשר להבדיל לפי זמן התגובה')
      noSecret(hidden)
    }
  })
}

test('לקיחת משימה (POST automation): מאגר פרטי ומאגר שלא קיים זהים, גם כשבדיקת ההרשאה נכשלת', async () => {
  const take = async (repo, permissionStatus) => {
    const w = world({ permissionStatus })
    try {
      const r = await handleAutomationRequest({ request: post('/api/developers/automation'), body: { op: 'take', repo, number: 1, clientKey: 'client-key-1' } }, {
        env: { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_AUTOMATION_ENABLED: '1', DEVELOPER_HUB_AUTOMATION_TAKE: '1', NEXTAUTH_URL: 'https://otzaria.org' },
        getSession: async () => ({ user: { id: 'u1' } }), loadUser: async () => ({ role: 'user' }), getIdentity: async () => ({ id: 7, login: 'stranger' }),
        github: { loadIssueState: async () => assert.fail('נקרא פריט לפני הרשאה') }, store: createMemoryStore(), runAction: async () => assert.fail('כתיבה'),
        canSeeRepo: (name) => w.access('stranger').canSee(name), logger: { info() {}, warn() {} },
      })
      return [r.status, r.body]
    } catch (error) { return ['throw', error.kind] }
  }
  for (const s of [404, 500, 429]) assert.deepEqual(await take(SECRET, s), await take('no-such-repo', s), `בדיקת הרשאה ${s}`)
})

test('משימה שעברה למאגר פרטי: התשובה "הועברה" בלי שם המאגר החדש', async () => {
  const r = await handleAutomationRequest({ request: post('/api/developers/automation'), body: { op: 'take', repo: 'public-repo', number: 5, clientKey: 'client-key-1' } }, {
    env: { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_AUTOMATION_ENABLED: '1', DEVELOPER_HUB_AUTOMATION_TAKE: '1', NEXTAUTH_URL: 'https://otzaria.org' },
    getSession: async () => ({ user: { id: 'u1' } }), loadUser: async () => ({ role: 'user' }), getIdentity: async () => ({ id: 7, login: 'stranger' }),
    github: { loadIssueState: async () => ({ issueId: 'I_5', number: 5, repo: SECRET, repoOwner: ORG, state: 'OPEN', labels: [], assignees: [] }), permission: async () => 'read' },
    canSeeRepo: async () => true, store: createMemoryStore(), runAction: async () => assert.fail('כתיבה'), logger: { info() {}, warn() {} },
  })
  assert.deepEqual([r.status, r.body.outcome], [409, 'moved'])
  noSecret(r)
})

// ===== ספירות של משימות משנה =====
const sub = (name, state = 'OPEN', number = 1) => ({ number, title: 'x', state, repository: { name, owner: { login: ORG } } })

test('חלונית הפרטים: משימת משנה במאגר לא נגיש לא נספרת', async () => {
  const issue = {
    id: 'I_1', number: 1, title: 't', url: 'u', state: 'OPEN', createdAt: 'x', updatedAt: 'x', comments: { totalCount: 0, nodes: [] }, timelineItems: { nodes: [] },
    subIssues: { totalCount: 3, nodes: [sub('public-repo'), sub(SECRET), sub(SECRET, 'CLOSED', 2)] },
  }
  const details = await fetchItemDetails({ github: { graphql: async () => ({ repository: { issue } }) }, access: { canSee: async (r) => r === 'public-repo' }, org: ORG, kind: 'issue', repo: 'public-repo', number: 1 })
  assert.equal(details.subIssues.length, 1)
  assert.equal(details.subIssuesTotal, 1, 'הספירה גילתה פריטים מוסתרים')
})

test('רשימת האיסויים: סיכום משימות המשנה נספר רק ממאגרים נראים; בלי פריט נראה — אין סיכום', () => {
  const ctx = { org: ORG, descriptors: [{ repo: 'public-repo', maintainers: [] }] }
  const node = (summary, nodes) => ({ id: 'I', number: 1, title: 't', repository: { name: 'public-repo', owner: { login: ORG } }, state: 'OPEN', subIssuesSummary: summary, subIssues: { nodes } })
  assert.match(ISSUE_NODE_FIELDS, /subIssues\(first:\d+\)\{nodes\{state repository\{name owner\{login\}\}\}\}/)
  assert.equal(issueNodeToWorkItem(node({ total: 1, completed: 0 }, [sub(SECRET)]), ctx).subIssues, null)
  assert.deepEqual(issueNodeToWorkItem(node({ total: 3, completed: 2 }, [sub('public-repo'), sub(SECRET, 'CLOSED'), sub('public-repo', 'CLOSED')]), ctx).subIssues, { total: 2, completed: 1 })
  assert.deepEqual(issueNodeToWorkItem(node({ total: 40, completed: 9 }, [sub('public-repo')]), ctx).subIssues, { total: 40, completed: 9 }, 'הכול נראה: הסיכום המלא נשאר')
})

// ===== כלי ההעברה =====
const facts = (repo, o = {}) => ({
  repo, number: 5, nodeId: 'I_5', databaseId: 5, title: 't', body: '', url: 'u', state: 'open', stateReason: null, visibility: 'public', archived: false,
  labels: [], assignees: [], milestone: null, issueType: null, commentsCount: 0, projectItems: [], linkedPrs: [], ...o,
})
function transferDeps({ github = {}, reports } = {}) {
  return {
    env: { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_TRANSFER_ENABLED: '1', DEVELOPER_HUB_TRANSFER_CLONE: '1', DEVELOPER_HUB_TRANSFER_SPLIT: '1', NEXTAUTH_URL: 'https://otzaria.org' },
    getSession: async () => ({ user: { id: 'u1' } }), loadUser: async () => ({ role: 'developer' }), getIdentity: async () => ({ id: 7, login: 'dev-a' }),
    store: createMemoryStore(), reports, logger: { info() {}, warn() {} },
    github: {
      permission: async (repo) => (repo === SECRET ? null : 'write'), loadIssueFacts: async (repo) => facts(repo),
      loadRepoFacts: async (repo) => ({ repo, found: true, archived: false, issuesEnabled: true, visibility: 'public', labels: [], milestones: [], issueTypes: [], assignableLogins: [] }),
      listSubIssues: async () => [], resolveIssueLocation: async () => null, ...github,
    },
  }
}
const transfer = (body, deps) => handleTransferOperation({ request: post('/api/developers/transfer'), body }, deps)
const PREVIEW = { op: 'transfer-preview', repo: 'public-repo', number: 5, targetRepo: 'other-public' }

test('תצוגה מקדימה להעברה: PR מקושר במאגר לא נגיש לא נקרא בשמו ולא נספר; הגלוי נשאר', async () => {
  const deps = transferDeps({ github: { loadIssueFacts: async (repo) => facts(repo, { linkedPrs: [{ key: `${SECRET}#3`, state: 'open' }, { key: 'public-repo#40', state: 'open' }] }) } })
  const r = await transfer(PREVIEW, deps)
  assert.equal(r.status, 200)
  noSecret(r)
  assert.deepEqual(r.body.preview.linkedPrs, { open: ['public-repo#40'], total: 1 })
})

test('תצוגה מקדימה להעברה: מיקום קודם של דיווח במאגר לא נגיש — ההיסטוריה נספרת, בלי השם', async () => {
  const deps = transferDeps({ reports: { byLocation: async () => ({ reportId: 'rep-1', history: [{ repo: SECRET, number: 8, movedAt: '2026-01-01T00:00:00Z' }] }) } })
  const r = await transfer(PREVIEW, deps)
  assert.equal(r.status, 200)
  noSecret(r)
  assert.equal(r.body.preview.history.count, 1)
  assert.ok(r.body.preview.warnings.some((w) => w.code === 'repeated_transfer'))
})

test('אימות העברה: issue שהגיע למאגר לא נגיש — 403 בלי שם המאגר', async () => {
  const deps = transferDeps({ github: { resolveIssueLocation: async () => ({ repo: SECRET, number: 9, nodeId: 'I_5' }) } })
  const preview = await transfer(PREVIEW, deps)
  const r = await transfer({ op: 'transfer-verify', repo: 'public-repo', number: 5, snapshotKey: preview.body.snapshotKey }, deps)
  assert.equal(r.status, 403)
  noSecret(r)
})

test('סגירת אב: משימת משנה במאגר לא נגיש לא נקראת בשמה ולא נספרת, וגם לא מתירה סגירה', async () => {
  const child = (repo, state) => ({ repo, number: 3, title: 't', body: '', state, stateReason: null })
  const check = (subs) => transfer({ op: 'parent-close-check', repo: 'public-repo', number: 5 }, transferDeps({ github: { listSubIssues: async () => subs } }))
  const mixed = await check([child('public-repo', 'closed'), child(SECRET, 'open')])
  assert.equal(mixed.status, 200)
  noSecret(mixed)
  assert.equal(mixed.body.progress.total, 1)
  assert.equal(mixed.body.verdict.allowed, false, 'אסור לומר "הכול סגור" כשלא הכול נבדק')
  const hiddenClosed = await check([child('public-repo', 'closed'), child(SECRET, 'closed')])
  assert.deepEqual(hiddenClosed.body, mixed.body, 'המצב של הפריט המוסתר לא נחשף')
  assert.equal((await check([child('public-repo', 'closed')])).body.verdict.allowed, true)
})

test('PR מקושר מארגון אחר באותו שם מאגר אינו מוצג כאילו הוא מהארגון', () => {
  const pr = (number, login) => ({ source: { number, state: 'OPEN', repository: { name: 'public-repo', owner: { login } } } })
  const f = issueFactsFromNode('public-repo', {}, { id: 'I', number: 1, timelineItems: { nodes: [pr(1, 'someone-else'), pr(2, ORG)] } })
  assert.deepEqual(f.linkedPrs, [{ key: 'public-repo#2', state: 'open' }])
})

// ===== כללי ההקצאה =====
test('כללי הקצאה: כלל שכולל מאגר לא נגיש נעלם ממפתח (רשימה, יומן, הודעות שגיאה, תצוגה מקדימה) — כאילו אינו קיים; מנהל כללי רואה אותו', async () => {
  const store = createMemoryStore()
  const rule = (id, repos) => ({ id, name: id, description: 'כלל לבדיקה', priority: 10, conditions: { repos, labels: { any: ['bug'] } }, actions: [{ type: 'routingQueue', queue: 'search' }] })
  const deps = (role, login, perms) => ({
    env: { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_AUTOMATION_ENABLED: '1', DEVELOPER_HUB_AUTOMATION_RULES: '1', NEXTAUTH_URL: 'https://otzaria.org' },
    getSession: async () => ({ user: { id: 'u1' } }), loadUser: async () => ({ role }), getIdentity: async () => ({ login }), store,
    github: { permission: async (repo) => perms[repo] ?? null }, queues: { search: { he: 'חיפוש', owners: ['maint'] } },
    loadItems: async () => [makeIssue({ labels: ['bug'] })], logger: { info() {}, warn() {} },
  })
  const call = (d, body) => handleRulesRequest({ request: post('/api/developers/automation/rules'), body }, d)
  const admin = deps('admin', 'boss', { otzaria: 'admin', [SECRET]: 'admin' })
  const dev = deps('developer', 'dev-a', { otzaria: 'maintain' })
  for (const r of [rule('open-rule', ['otzaria']), rule('mixed-rule', ['otzaria', SECRET])]) assert.equal((await call(admin, { op: 'save', rule: r })).status, 200)
  assert.equal((await call(admin, { op: 'set-enabled', id: 'mixed-rule', expectedVersion: 1, enabled: true })).status, 200)
  await store.append('audit', { kind: 'rules-apply', itemKey: `${SECRET}#4`, ruleId: 'open-rule', outcome: 'applied', at: '2026-12-01T00:00:00Z' })

  const list = await call(dev, { op: 'list' })
  noSecret(list)
  assert.deepEqual(list.body.rules.map((r) => r.id), ['open-rule'])
  const log = await call(dev, { op: 'audit' })
  noSecret(log)
  assert.ok(log.body.entries.length > 0 && log.body.entries.every((e) => e.ruleId === 'open-rule'))
  for (const body of [{ op: 'set-enabled', expectedVersion: 2, enabled: false }, { op: 'delete', expectedVersion: 2 }, { op: 'preview' }]) {
    const idKey = body.op === 'preview' ? 'ruleId' : 'id'
    const hidden = await call(dev, { ...body, [idKey]: 'mixed-rule' })
    assert.deepEqual(hidden, await call(dev, { ...body, [idKey]: 'no-such-rule' }), body.op)
  }
  const takeover = await call(dev, { op: 'save', expectedVersion: 2, rule: rule('mixed-rule', ['otzaria']) })
  noSecret(takeover)
  assert.equal(takeover.status, 404)
  const preview = await call(dev, { op: 'preview' })
  assert.equal(preview.status, 200)
  assert.ok(!JSON.stringify(preview.body).includes('mixed-rule'))
  for (const op of ['approve-inventory', 'apply-inventory']) {
    const r = await call(dev, { op, digest: preview.body.preview.digest, confirmInventory: true })
    assert.equal(r.status, 403, `${op}: כלל שאין סמכות לנהל אותו עדיין חוסם`)
    noSecret(r)
  }
  assert.deepEqual((await call(admin, { op: 'list' })).body.rules.map((r) => r.id).sort(), ['mixed-rule', 'open-rule'])
})
