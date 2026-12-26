/**
 * API מסך כללי ההקצאה (rulesApi.js): שערים (מתג, CSRF, session, תפקיד, חשבון מקושר), סמכות לפי מאגר, יצירה כבויה ו-dry-run,
 * הפעלה שאינה מכבה dry-run, עריכה במקביל, תצוגה מקדימה על פריטים שהצופה רואה, והחלה על מלאי קיים בשני צעדים נפרדים עם
 * confirmInventory:true. GitHub ו-#330 מדומים — אין רשת, אין כתיבה אמיתית. הרצה: node --test src/lib/devhub/automation/rulesApi.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeIssue } from '../hub/testing/fixtures.js'
import { createMemoryStore } from './store.js'
import { handleRulesRequest, resolveAssigneeInfo, RULES_OPS, trimPreview } from './rulesApi.js'

const ENV = { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_AUTOMATION_ENABLED: '1', DEVELOPER_HUB_AUTOMATION_RULES: '1', NEXTAUTH_URL: 'https://otzaria.org' }
const req = (headers = { origin: 'https://otzaria.org', 'sec-fetch-site': 'same-origin' }) => new Request('https://otzaria.org/api/developers/automation/rules', { method: 'POST', headers })
const QUEUES = { search: { he: 'חיפוש', owners: ['maint'] } }
const RULE = {
  id: 'search-bugs', name: 'באגים בחיפוש', description: 'באגים בחיפוש עוברים לתור החיפוש', priority: 10,
  conditions: { repos: ['otzaria'], labels: { any: ['bug'] } }, actions: [{ type: 'routingQueue', queue: 'search' }],
}

function deps(over = {}) {
  const sent = []
  return {
    sent,
    env: { ...ENV, ...(over.env || {}) },
    getSession: async () => ('session' in over ? over.session : { user: { id: 'u1' } }),
    loadUser: async () => ('user' in over ? over.user : { role: 'developer' }),
    getIdentity: async () => ('identity' in over ? over.identity : { login: 'maint' }),
    store: 'store' in over ? over.store : createMemoryStore(),
    github: { async permission(repo) { return over.perms?.[repo] ?? 'maintain' } },
    queues: QUEUES,
    loadItems: async () => over.items ?? [makeIssue({ labels: ['bug'] })],
    resolveAssignees: async () => ({}),
    runAction: async (b) => { sent.push(b); return { status: 200, body: { ok: true, result: 'done' } } },
    logger: { info() {}, warn() {} },
  }
}
const call = (d, body, headers) => handleRulesRequest({ request: req(headers), body }, d)

test('כבוי כברירת מחדל: בלי מתג ראשי / מתג RULES / מתג האזור — 404 לפני session ולפני כל פנייה', async () => {
  for (const env of [{ DEVELOPER_HUB_AUTOMATION_ENABLED: '' }, { DEVELOPER_HUB_AUTOMATION_RULES: '' }, { DEVELOPER_HUB_ENABLED: '' }]) {
    const d = deps({ env })
    let touched = false
    d.getSession = async () => { touched = true }
    assert.equal((await call(d, { op: 'list' })).status, 404)
    assert.equal(touched, false)
  }
})

test('שערים: CSRF 403, בלי session 401, תפקיד שאינו מפתח / מנהל 403, בלי חשבון מקושר 403, בלי אחסון 503, פעולה לא מוכרת 400', async () => {
  assert.equal((await call(deps(), { op: 'list' }, { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' })).body.error, 'csrf_rejected')
  assert.equal((await call(deps({ session: null }), { op: 'list' })).status, 401)
  assert.equal((await call(deps({ user: { role: 'user' } }), { op: 'list' })).body.error, 'forbidden_role')
  assert.equal((await call(deps({ identity: null }), { op: 'list' })).body.error, 'github_not_linked')
  assert.equal((await call(deps({ store: null }), { op: 'list' })).status, 503)
  assert.equal((await call(deps(), { op: 'drop-tables' })).status, 400)
  assert.equal((await call(deps(), null)).status, 400)
  assert.ok(RULES_OPS.includes('apply-inventory'))
})

test('אימות קלט: מזהה כלל, גרסה חובה לעריכה / מחיקה, enabled בוליאני, digest תקין', async () => {
  const d = deps()
  for (const body of [{ op: 'delete', id: 'Bad Id', expectedVersion: 1 }, { op: 'delete', id: 'search-bugs' }, { op: 'set-enabled', id: 'search-bugs', expectedVersion: 1, enabled: 'yes' },
    { op: 'save' }, { op: 'approve-inventory', digest: 'zz', confirmInventory: true }, { op: 'preview', ruleId: '../x' }]) {
    assert.equal((await call(d, body)).status, 400, JSON.stringify(body))
  }
})

test('יצירה: כבויה ו-dry-run; מי שאין לו maintain במאגר — 403; כלל בלי הגבלת מאגר — מנהל כללי בלבד; כפילות — 409', async () => {
  const d = deps()
  const created = await call(d, { op: 'save', rule: { ...RULE, enabled: true, dryRun: false } })
  assert.equal(created.status, 200)
  assert.deepEqual([created.body.rule.enabled, created.body.rule.dryRun], [false, true])
  assert.equal((await call(d, { op: 'save', rule: RULE })).status, 409)
  const weak = deps({ perms: { otzaria: 'write' } })
  const denied = await call(weak, { op: 'save', rule: RULE })
  assert.deepEqual([denied.status, denied.body.outcome], [403, 'forbidden'])
  const global = await call(deps(), { op: 'save', rule: { ...RULE, id: 'all-bugs', conditions: { labels: { any: ['bug'] } } } })
  assert.equal(global.status, 403)
  assert.match(global.body.message, /מנהל כללי/)
  const adminGlobal = await call(deps({ user: { role: 'admin' } }), { op: 'save', rule: { ...RULE, id: 'all-bugs', conditions: { labels: { any: ['bug'] } } } })
  assert.equal(adminGlobal.status, 200)
  const bad = await call(deps(), { op: 'save', rule: { ...RULE, description: 'english only' } })
  assert.equal(bad.status, 400)
})

test('הפעלה / כיבוי: set-enabled אינו מכבה dry-run; עריכה על גרסה ישנה — 409; כלל שנמחק נעלם מהרשימה', async () => {
  const d = deps()
  await call(d, { op: 'save', rule: RULE })
  const on = await call(d, { op: 'set-enabled', id: 'search-bugs', enabled: true, expectedVersion: 1 })
  assert.equal(on.status, 200)
  assert.deepEqual([on.body.rule.enabled, on.body.rule.dryRun], [true, true], 'מופעל אבל עדיין תוכנית בלבד')
  assert.ok(on.body.rule.enabledAt)
  const stale = await call(d, { op: 'set-enabled', id: 'search-bugs', enabled: false, expectedVersion: 1 })
  assert.deepEqual([stale.status, stale.body.outcome], [409, 'conflict'])
  const off = await call(d, { op: 'set-enabled', id: 'search-bugs', enabled: false, expectedVersion: 2 })
  assert.equal(off.body.rule.enabled, false)
  const list = await call(d, { op: 'list' })
  assert.equal(list.body.rules.length, 1)
  assert.equal(list.body.rules[0].canManage.ok, true)
  assert.deepEqual(list.body.queues, QUEUES)
  assert.equal(list.body.globalDryRun, true)
  assert.equal((await call(d, { op: 'delete', id: 'search-bugs', expectedVersion: 3 })).status, 200)
  assert.equal((await call(d, { op: 'list' })).body.rules.length, 0)
  assert.equal((await call(d, { op: 'set-enabled', id: 'search-bugs', enabled: true, expectedVersion: 4 })).status, 404)
})

test('יומן: כל שינוי נרשם, והתצוגה מחזירה רק רשומות של כללים', async () => {
  const d = deps()
  await call(d, { op: 'save', rule: RULE })
  await call(d, { op: 'set-enabled', id: 'search-bugs', enabled: true, expectedVersion: 1 })
  await d.store.append('audit', { kind: 'claims', outcome: 'taken' })
  const audit = await call(d, { op: 'audit' })
  assert.equal(audit.status, 200)
  assert.deepEqual(audit.body.entries.map((e) => e.outcome).sort(), ['created', 'enabled'])
  assert.ok(audit.body.entries.every((e) => e.actor === 'maint' && e.at))
})

test('תצוגה מקדימה: על טיוטה לא שמורה ועל כלל שמור (גם כבוי) — על הפריטים שנטענו בלבד, בלי כתיבה', async () => {
  const d = deps({ items: [makeIssue({ number: 1, labels: ['bug'] }), makeIssue({ number: 2, labels: [] })] })
  const draft = await call(d, { op: 'preview', draft: RULE })
  assert.equal(draft.status, 200)
  assert.equal(draft.body.preview.totals.matchedItems, 1)
  assert.equal(draft.body.preview.items[0].itemKey, 'otzaria#1')
  assert.equal(draft.body.preview.items[0].planned[0].value, 'route:search')
  assert.match(draft.body.preview.digest, /^[a-f0-9]+$/)
  const bad = await call(d, { op: 'preview', draft: { ...RULE, actions: [{ type: 'routingQueue', queue: 'nope' }] } })
  assert.equal(bad.status, 400)
  await call(d, { op: 'save', rule: RULE })
  const saved = await call(d, { op: 'preview', ruleId: 'search-bugs' })
  assert.equal(saved.body.preview.totals.ops, 1)
  assert.equal((await call(d, { op: 'preview', ruleId: 'missing-rule' })).status, 404)
  assert.equal(d.sent.length, 0)
})

test('החלה על מלאי קיים: בלי confirmInventory — 400; digest שהשתנה — 409; בלי אישור — לא נשלח דבר; ב-dry-run גלובלי — תוכנית בלבד', async () => {
  const d = deps({ env: { DEVELOPER_HUB_AUTOMATION_DRY_RUN: '0' } })
  await call(d, { op: 'save', rule: RULE })
  await call(d, { op: 'set-enabled', id: 'search-bugs', enabled: true, dryRun: false, expectedVersion: 1 })
  const pv = await call(d, { op: 'preview' })
  const digest = pv.body.preview.digest
  assert.equal(pv.body.preview.totals.ops, 1)
  assert.equal((await call(d, { op: 'approve-inventory', digest })).body.error, 'confirm_required')
  assert.equal((await call(d, { op: 'apply-inventory', digest, confirmInventory: false })).status, 400)
  assert.equal((await call(d, { op: 'approve-inventory', digest: 'a'.repeat(32), confirmInventory: true })).body.error, 'digest_changed')
  const noApproval = await call(d, { op: 'apply-inventory', digest, confirmInventory: true })
  assert.deepEqual([noApproval.status, noApproval.body.outcome], [409, 'needs-approval'])
  assert.equal(d.sent.length, 0, 'בלי אישור נפרד לא נשלח דבר')
  const approved = await call(d, { op: 'approve-inventory', digest, confirmInventory: true })
  assert.deepEqual([approved.status, approved.body.outcome], [200, 'approved'])
  const applied = await call(d, { op: 'apply-inventory', digest, confirmInventory: true })
  assert.deepEqual([applied.status, applied.body.outcome, applied.body.ok], [200, 'applied', true])
  assert.equal(d.sent.length, 1)
  assert.equal(d.sent[0].action, 'set-labels')
  assert.deepEqual(d.sent[0].add, ['route:search'])
  const again = await call(d, { op: 'apply-inventory', digest, confirmInventory: true })
  assert.equal(again.body.outcome, 'needs-approval', 'האישור חד-פעמי')
})

test('ברירת מחדל dry-run גלובלי: גם עם אישור ההחלה מחזירה dry-run ולא כותבת', async () => {
  const d = deps()
  await call(d, { op: 'save', rule: RULE })
  await call(d, { op: 'set-enabled', id: 'search-bugs', enabled: true, dryRun: false, expectedVersion: 1 })
  const digest = (await call(d, { op: 'preview' })).body.preview.digest
  await call(d, { op: 'approve-inventory', digest, confirmInventory: true })
  const out = await call(d, { op: 'apply-inventory', digest, confirmInventory: true })
  assert.deepEqual([out.status, out.body.outcome, out.body.dryRun], [200, 'dry-run', true])
  assert.equal(d.sent.length, 0)
})

test('כיבוי חירום: אין ביצוע וההודעה בעברית', async () => {
  const d = deps({ env: { DEVELOPER_HUB_AUTOMATION_DRY_RUN: '0', DEVELOPER_HUB_AUTOMATION_KILL: '1' } })
  await call(d, { op: 'save', rule: RULE })
  await call(d, { op: 'set-enabled', id: 'search-bugs', enabled: true, dryRun: false, expectedVersion: 1 })
  const digest = (await call(d, { op: 'preview' })).body.preview.digest
  await call(d, { op: 'approve-inventory', digest, confirmInventory: true })
  const out = await call(d, { op: 'apply-inventory', digest, confirmInventory: true })
  assert.equal(out.status, 423)
  assert.equal(out.body.outcome, 'killed')
  assert.equal(d.sent.length, 0)
})

test('trimPreview חותך רשימה ארוכה אבל שומר ספירות וחתימה; resolveAssigneeInfo — ההרשאה הנמוכה ביותר, וחסר = null', async () => {
  const perItem = Array.from({ length: 250 }, (_, i) => ({ itemKey: `r#${i}`, matched: ['x'], planned: [], skipped: [] }))
  const t = trimPreview({ totals: { items: 250 }, perRule: {}, digest: 'abc', perItem })
  assert.deepEqual([t.items.length, t.truncated, t.digest, t.totals.items], [200, true, 'abc', 250])
  const github = { async permission(repo) { return { a: 'maintain', b: 'triage', c: null }[repo] ?? null } }
  const rules = [{ conditions: { repos: ['a', 'b'] }, actions: [{ type: 'assign', login: 'u1' }] }, { conditions: { repos: ['a', 'c'] }, actions: [{ type: 'assign', login: 'u2' }] }, { conditions: { repos: [] }, actions: [{ type: 'assign', login: 'u3' }] }]
  assert.deepEqual(await resolveAssigneeInfo(rules, github), { u1: { permission: 'triage' }, u2: { permission: null } })
  assert.deepEqual(await resolveAssigneeInfo(rules, null), {})
})
