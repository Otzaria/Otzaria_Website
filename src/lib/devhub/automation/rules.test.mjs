/**
 * מנוע כללי ההקצאה: אימות, התאמה, הערכה (עדיפות, התנגשות, אי-דריסה של החלטות ידניות, זמינות מפתח), סמכות, תצוגה מקדימה,
 * אישור נפרד להחלת מלאי קיים, ביצוע דרך #330 מאחורי מתגים ו-dry-run, ויומן. הכול מדומה — אין רשת ואין כתיבה אמיתית.
 * הרצה: node --test src/lib/devhub/automation/rules.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeIssue } from '../hub/testing/fixtures.js'
import { createMemoryStore } from './store.js'
import { PROTECTED_LABELS, canManageRule, checkAssignee, evaluateRules, matchesRule, previewRules, reportSourceOf, validateRule } from './rules.js'
import { activeRules, applyRules, approveInventory, deleteRule, listRules, saveRule } from './rulesRunner.js'
import { setKillSwitch } from './loopGuard.js'

const QUEUES = { search: { he: 'חיפוש', owners: ['maint'] } }
const silent = { info() {}, warn() {} }
const raw = (o = {}) => ({
  id: 'search-bugs', name: 'באגים בחיפוש', description: 'באגים בחיפוש עוברים לתור החיפוש', priority: 10,
  conditions: { repos: ['otzaria'], labels: { any: ['bug'] } }, actions: [{ type: 'routingQueue', queue: 'search' }], ...o,
})
const rule = (o = {}) => { const v = validateRule({ ...raw(), enabled: true, dryRun: false, ...o }, { queues: QUEUES }); assert.ok(v.ok, v.errors?.join()); return v.rule }
const issue = (o = {}) => makeIssue({ labels: ['bug'], ...o })

test('אימות כלל: שדות חובה בעברית, מזהה, עדיפות; כלל בלי תנאים נדחה; ברירת מחדל כבוי ו-dry-run', () => {
  const ok = validateRule(raw(), { queues: QUEUES })
  assert.equal(ok.ok, true)
  assert.deepEqual([ok.rule.enabled, ok.rule.dryRun], [false, true])
  const bad = (o) => validateRule(raw(o), { queues: QUEUES })
  assert.match(bad({ description: 'english only' }).errors.join(), /בעברית/)
  assert.match(bad({ id: 'Bad Id' }).errors.join(), /מזהה/)
  assert.match(bad({ priority: 0 }).errors.join(), /עדיפות/)
  assert.match(bad({ name: '' }).errors.join(), /שם/)
  assert.match(bad({ conditions: {} }).errors.join(), /בלי תנאים/)
  assert.match(bad({ conditions: { repos: ['bad repo!'] } }).errors.join(), /מאגרים/)
  assert.match(bad({ actions: [] }).errors.join(), /פעולה/)
  assert.match(bad({ actions: [{ type: 'routingQueue', queue: 'nope' }] }).errors.join(), /תור ניתוב/)
  assert.match(bad({ actions: [{ type: 'delete-repo' }] }).errors.join(), /סוג פעולה/)
  assert.match(validateRule(null).errors.join(), /מזהה/)
})

test('אימות פעולות: תוויות שמורות וסטטוס סוגר נדחים; תחום/עדיפות/סטטוס ידועים בלבד', () => {
  for (const label of PROTECTED_LABELS) assert.match(validateRule(raw({ actions: [{ type: 'addLabel', label }] })).errors.join(), /אוטומציות אחרות/, label)
  assert.match(validateRule(raw({ actions: [{ type: 'addLabel', label: 'route:search' }] })).errors.join(), /תורי ניתוב/)
  assert.match(validateRule(raw({ actions: [{ type: 'setStatus', status: 'הושלם' }] })).errors.join(), /סיום/)
  assert.equal(validateRule(raw({ actions: [{ type: 'setStatus', status: 'מוכן לטיפול' }, { type: 'setArea', area: 'PDF' }, { type: 'setPriority', priority: 'High' }, { type: 'addLabel', label: 'triaged' }, { type: 'addToProject' }, { type: 'assign', login: 'dev-a' }] }), { queues: QUEUES }).ok, true)
  assert.match(validateRule(raw({ actions: [{ type: 'setArea', area: 'x' }] })).errors.join(), /תחום/)
  assert.match(validateRule(raw({ actions: [{ type: 'setPriority', priority: 'P9' }] })).errors.join(), /עדיפות/)
  assert.match(validateRule(raw({ actions: [{ type: 'assign', login: 'bad login!' }] })).errors.join(), /GitHub/)
})

test('התאמה: מאגר/ים, תוויות any/all/none, סוג, תחום, מקור הפריט ומקור הדיווח — בשילוב AND', () => {
  const r = (conditions) => rule({ conditions })
  assert.equal(matchesRule(r({ repos: ['otzaria', 'otzaria-library'] }), issue()), true)
  assert.equal(matchesRule(r({ repos: ['other'] }), issue()), false)
  assert.equal(matchesRule(r({ labels: { all: ['bug', 'ui'] } }), issue({ labels: ['bug'] })), false)
  assert.equal(matchesRule(r({ labels: { all: ['bug', 'ui'] } }), issue({ labels: ['UI', 'Bug'] })), true, 'ללא רגישות לאותיות')
  assert.equal(matchesRule(r({ labels: { none: ['wontfix'] }, repos: ['otzaria'] }), issue({ labels: ['wontfix'] })), false)
  assert.equal(matchesRule(r({ issueTypes: ['Bug'] }), issue({ issueType: 'Bug' })), true)
  assert.equal(matchesRule(r({ issueTypes: ['Bug'] }), issue({ issueType: null })), false)
  assert.equal(matchesRule(r({ areas: ['PDF'] }), issue({ area: 'PDF' })), true)
  assert.equal(matchesRule(r({ sources: ['automation'] }), issue({ source: 'human' })), false)
  assert.equal(reportSourceOf(issue({ labels: ['from-app'] })), 'app')
  assert.equal(reportSourceOf(issue({ reportLink: { reportId: 'r' } })), 'app')
  assert.equal(reportSourceOf(issue({ labels: ['from-forum'] })), 'forum')
  assert.equal(reportSourceOf(issue()), 'github')
  assert.equal(matchesRule(r({ reportSources: ['app'], repos: ['otzaria'], labels: { any: ['bug'] } }), issue({ labels: ['bug', 'from-app'] })), true)
  assert.equal(matchesRule(r({ reportSources: ['app'], repos: ['otzaria'], labels: { any: ['bug'] } }), issue({ labels: ['bug'] })), false)
})

test('הערכה: תור ניתוב מוסיף תווית route:* בלבד — לא משייך מפתח; כלל כבוי לא פועל; פלט כפעולות #330', () => {
  const ev = evaluateRules([rule()], issue(), { queues: QUEUES })
  assert.deepEqual(ev.ops.map((o) => [o.action, o.add, o.expected]), [['set-labels', ['route:search'], ['bug']]])
  assert.equal(ev.ops[0].assignee, undefined)
  assert.deepEqual(evaluateRules([rule({ enabled: false })], issue()).ops, [])
  assert.deepEqual(evaluateRules([rule()], makeIssue({ labels: ['bug'], state: 'closed' })).planned, [])
  assert.deepEqual(evaluateRules([rule()], makeIssue({ kind: 'pr', labels: ['bug'] })).planned, [])
})

test('הערכה: כלל ב-dry-run מסומן simulated ואינו נכנס לפעולות לביצוע; תווית מאוחדת לפעולה אחת', () => {
  const sim = evaluateRules([rule({ dryRun: true })], issue())
  assert.equal(sim.planned[0].simulated, true)
  assert.equal(previewRules([rule({ dryRun: true })], [issue()]).ops.length, 0)
  const multi = evaluateRules([rule({ actions: [{ type: 'routingQueue', queue: 'search' }, { type: 'addLabel', label: 'triaged' }] })], issue(), { queues: QUEUES })
  assert.equal(multi.ops.length, 1)
  assert.deepEqual(multi.ops[0].add.sort(), ['route:search', 'triaged'])
})

test('התנגשות בין כללים: הנמוך-במספר מנצח בשדה בלעדי; אותו ערך — duplicate; תוויות מצטברות; stopOnMatch עוצר', () => {
  const a = rule({ id: 'a-rule', priority: 5, actions: [{ type: 'setPriority', priority: 'High' }, { type: 'addLabel', label: 'x1' }] })
  const b = rule({ id: 'b-rule', priority: 9, actions: [{ type: 'setPriority', priority: 'Low' }, { type: 'addLabel', label: 'x2' }] })
  const ev = evaluateRules([b, a], issue(), { queues: QUEUES })
  assert.deepEqual(ev.planned.filter((p) => p.field === 'priority').map((p) => [p.ruleId, p.value]), [['a-rule', 'High']])
  const conflict = ev.skipped.find((s) => s.code === 'conflict')
  assert.deepEqual([conflict.ruleId, conflict.by], ['b-rule', 'a-rule'])
  assert.deepEqual(ev.ops.find((o) => o.action === 'set-labels').add.sort(), ['x1', 'x2'])
  const same = evaluateRules([a, rule({ id: 'c-rule', priority: 11, actions: [{ type: 'setPriority', priority: 'High' }] })], issue())
  assert.equal(same.skipped.find((s) => s.ruleId === 'c-rule').code, 'duplicate')
  const stop = evaluateRules([rule({ id: 'a-rule', priority: 5, stopOnMatch: true, actions: [{ type: 'addLabel', label: 'x1' }] }), b], issue())
  assert.deepEqual(stop.matched, ['a-rule'])
})

test('לא דורס החלטות ידניות: תחום/עדיפות/סטטוס/מטפל/תור שכבר נקבעו מדולגים; אותו ערך — already; פריט מסומן no-automation נעול', () => {
  const r = rule({ actions: [{ type: 'setArea', area: 'PDF' }, { type: 'setPriority', priority: 'High' }, { type: 'setStatus', status: 'מוכן לטיפול' }, { type: 'routingQueue', queue: 'search' }] })
  const manual = issue({ area: 'חיפוש', areaSource: 'project', priority: 'Low', status: 'בעבודה', labels: ['bug', 'route:other'] })
  const ev = evaluateRules([r], manual, { queues: QUEUES })
  assert.deepEqual(ev.planned, [])
  assert.deepEqual(ev.skipped.map((s) => s.code), ['manual', 'manual', 'manual', 'manual'])
  assert.deepEqual(ev.skipped[0].current, 'חיפוש')
  assert.equal(evaluateRules([r], issue({ priority: 'High' }), { queues: QUEUES }).skipped.find((s) => s.action === 'setPriority').code, 'already')
  assert.equal(evaluateRules([r], issue({ areaSource: 'repo', area: 'PDF', status: 'ממתין לסיווג' }), { queues: QUEUES }).planned.filter((p) => p.field === 'area' || p.field === 'status').length, 2, 'תחום מהמאגר וסטטוס "ממתין לסיווג" אינם החלטה ידנית')
  assert.equal(evaluateRules([r], issue({ labels: ['bug', 'no-automation'] }), { queues: QUEUES }).skipped[0].code, 'item-locked')
  const assign = rule({ actions: [{ type: 'assign', login: 'dev-a' }] })
  assert.equal(evaluateRules([assign], issue({ assignees: ['bob'] }), { assignees: { 'dev-a': { permission: 'write' } } }).skipped[0].code, 'manual')
  // ערך שנכתב בידי האוטומציה עצמה כן ניתן לשינוי
  assert.equal(evaluateRules([r], manual, { queues: QUEUES, automationOwned: { [manual.key]: ['priority'] } }).planned.some((p) => p.field === 'priority'), true)
})

test('הקצאה למפתח: נבדקות הרשאה, זמינות ועומס; מידע חסר — דילוג; מפתח תקין — assign', () => {
  const r = rule({ actions: [{ type: 'assign', login: 'dev-a' }] })
  const code = (assignees, extra = {}) => evaluateRules([r], issue(), { assignees, ...extra }).skipped[0]?.code ?? 'planned'
  assert.equal(code({}), 'unknown-assignee')
  assert.equal(code({ 'dev-a': { permission: null } }), 'no-permission')
  assert.equal(code({ 'dev-a': { permission: 'write', available: false } }), 'unavailable')
  assert.equal(code({ 'dev-a': { permission: 'write', load: 5 } }, { maxLoad: 5 }), 'overloaded')
  assert.equal(code({ 'dev-a': { permission: 'write', load: 4 } }, { maxLoad: 5 }), 'planned')
  const ok = evaluateRules([r], issue({ assignees: [] }), { assignees: { 'dev-a': { permission: 'triage' } } })
  assert.deepEqual(ok.ops.map((o) => [o.action, o.assignee, o.expected]), [['assign', 'dev-a', []]])
  assert.equal(checkAssignee('dev-a', { assignees: { 'dev-a': { permission: 'read' } } }).ok, true)
})

test('מלאי קיים מול נכנס: כלל שהופעל אחרי יצירת הפריט לא חל עליו במצב incoming; במצב inventory — כן', () => {
  const r = rule({ enabledAt: '2026-12-01T00:00:00Z' })
  const old = issue({ createdAt: '2026-11-01T00:00:00Z' })
  const fresh = issue({ createdAt: '2026-12-02T00:00:00Z', number: 2, key: 'otzaria#2' })
  assert.equal(evaluateRules([r], old, { mode: 'incoming', queues: QUEUES }).skipped[0].code, 'existing-inventory')
  assert.equal(evaluateRules([r], fresh, { mode: 'incoming', queues: QUEUES }).ops.length, 1)
  assert.equal(evaluateRules([r], old, { mode: 'inventory', queues: QUEUES }).ops.length, 1)
})

test('תצוגה מקדימה: ספירות לכל כלל, digest יציב ומשתנה כשהתוכנית משתנה', () => {
  const items = [issue(), issue({ number: 2, key: 'otzaria#2', nodeId: 'I_2' }), issue({ number: 3, key: 'otzaria#3', nodeId: 'I_3', labels: ['docs'] })]
  const p = previewRules([rule()], items, { queues: QUEUES })
  assert.deepEqual(p.totals, { items: 3, matchedItems: 2, ops: 2, skipped: 0 })
  assert.deepEqual(p.perRule['search-bugs'], { matched: 2, planned: 2, skipped: 0 })
  assert.equal(p.digest, previewRules([rule()], items, { queues: QUEUES }).digest)
  assert.notEqual(p.digest, previewRules([rule()], items.slice(0, 1), { queues: QUEUES }).digest)
})

test('סמכות: מנהל כללי תמיד; maintain בכל המאגרים של הכלל; כלל לכל הארגון — מנהל כללי בלבד', () => {
  const r = rule({ conditions: { repos: ['otzaria', 'otzaria-library'] } })
  assert.equal(canManageRule({ siteAdmin: true }, r).ok, true)
  assert.equal(canManageRule({ siteAdmin: false, permissionByRepo: { otzaria: 'maintain', 'otzaria-library': 'admin' } }, r).ok, true)
  assert.match(canManageRule({ siteAdmin: false, permissionByRepo: { otzaria: 'maintain', 'otzaria-library': 'write' } }, r).he, /otzaria-library/)
  assert.equal(canManageRule({ siteAdmin: false, permissionByRepo: {} }, r).ok, false)
  assert.equal(canManageRule({ siteAdmin: false }, rule({ conditions: { labels: { any: ['bug'] } } })).ok, false)
})

const admin = { login: 'admin', siteAdmin: true }
const maint = { login: 'maint', siteAdmin: false, permissionByRepo: { otzaria: 'maintain' } }
const writer = { login: 'dev', siteAdmin: false, permissionByRepo: { otzaria: 'write' } }

test('התמדה: יצירה כבויה ו-dry-run; הפעלה רושמת enabledAt; גרסה — עריכה במקביל מזוהה; מי שאינו מוסמך נדחה; יומן', async () => {
  let t = Date.parse('2026-12-06T10:00:00Z')
  const deps = { store: createMemoryStore({ now: () => t }), logger: silent, now: () => t, queues: QUEUES }
  const denied = await saveRule(deps, { actor: writer, rule: raw() })
  assert.deepEqual([denied.ok, denied.outcome], [false, 'forbidden'])
  const created = await saveRule(deps, { actor: maint, rule: { ...raw(), enabled: true, dryRun: false } })
  assert.deepEqual([created.ok, created.rule.enabled, created.rule.dryRun, created.rule.version], [true, false, true, 1])
  assert.equal((await saveRule(deps, { actor: maint, rule: raw() })).outcome, 'exists')
  const enabled = await saveRule(deps, { actor: maint, rule: { ...raw(), enabled: true, dryRun: false }, expectedVersion: 1 })
  assert.deepEqual([enabled.ok, enabled.rule.version, enabled.rule.enabledAt], [true, 2, '2026-12-06T10:00:00.000Z'])
  const stale = await saveRule(deps, { actor: admin, rule: { ...raw(), name: 'שם אחר' }, expectedVersion: 1 })
  assert.deepEqual([stale.ok, stale.outcome, stale.current.version], [false, 'conflict', 2])
  const hijack = await saveRule(deps, { actor: writer, rule: raw(), expectedVersion: 2 })
  assert.equal(hijack.outcome, 'forbidden')
  const otherRepo = await saveRule(deps, { actor: maint, rule: { ...raw(), conditions: { repos: ['otzaria-library'] } }, expectedVersion: 2 })
  assert.equal(otherRepo.outcome, 'forbidden', 'maint אינו מוסמך למאגר שאליו הכלל עובר')
  assert.equal((await listRules(deps.store))[0].version, 2)
  assert.equal((await deleteRule(deps, { actor: writer, id: 'search-bugs', expectedVersion: 2 })).outcome, 'forbidden')
  assert.equal((await deleteRule(deps, { actor: maint, id: 'search-bugs', expectedVersion: 2 })).ok, true)
  assert.equal(activeRules(await listRules(deps.store)).length, 0)
  const audit = (await deps.store.list('audit')).map((a) => a.value.outcome)
  assert.ok(['created', 'enabled', 'deleted'].every((o) => audit.includes(o)), audit.join())
})

const ON = { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_AUTOMATION_ENABLED: '1', DEVELOPER_HUB_AUTOMATION_RULES: '1', DEVELOPER_HUB_AUTOMATION_DRY_RUN: '0' }
function applyDeps(over = {}) {
  const sent = []
  return { sent, store: createMemoryStore(), logger: silent, queues: QUEUES, env: ON, runAction: async (b) => { sent.push(b); return { status: 200, body: { ok: true, result: 'done' } } }, ...over }
}

test('החלה: כבוי כברירת מחדל; dry-run כברירת מחדל מחזיר תצוגה בלי לשלוח; מתג כיבוי עוצר', async () => {
  const items = [issue()]
  const off = applyDeps({ env: {} })
  assert.equal((await applyRules(off, { rules: [rule()], items })).outcome, 'disabled')
  const dry = applyDeps({ env: { ...ON, DEVELOPER_HUB_AUTOMATION_DRY_RUN: undefined } })
  const d = await applyRules(dry, { rules: [rule()], items })
  assert.deepEqual([d.outcome, d.preview.ops.length, dry.sent.length], ['dry-run', 1, 0])
  const killed = applyDeps()
  await setKillSwitch(killed.store, { on: true, actor: 'admin' })
  assert.equal((await applyRules(killed, { rules: [rule()], items })).outcome, 'killed')
  assert.equal(killed.sent.length, 0)
  const noRunner = applyDeps({ runAction: null })
  assert.equal((await applyRules(noRunner, { rules: [rule()], items })).outcome, 'dry-run')
})

test('החלה על פריטים נכנסים: פעולות #330 עם expected ומפתח בקשה; הרצה חוזרת/מתהליך אחר — לא נשלחת פעמיים; שינוי ידני בינתיים (409) מדווח', async () => {
  const backing = new Map()
  const items = [issue()]
  const d1 = applyDeps({ store: createMemoryStore({ backing }) })
  const r1 = await applyRules(d1, { rules: [rule()], items })
  assert.equal(r1.outcome, 'applied')
  assert.deepEqual(d1.sent.map((s) => [s.action, s.add, s.expected, /^rule_[0-9a-f]{32}$/.test(s.idempotencyKey)]), [['set-labels', ['route:search'], ['bug'], true]])
  assert.equal(d1.sent[0].ruleIds, undefined, 'שדות פנימיים לא נשלחים')
  const d2 = applyDeps({ store: createMemoryStore({ backing }) })
  await applyRules(d2, { rules: [rule()], items })
  assert.equal(d2.sent.length, 0)
  const conflict = applyDeps({ runAction: async () => ({ status: 409, body: { ok: false, error: 'conflict' } }) })
  const r3 = await applyRules(conflict, { rules: [rule()], items })
  assert.equal(r3.outcome, 'partial')
  assert.equal(r3.results[0].ok, false)
  assert.ok((await conflict.store.list('audit')).some((a) => a.value.outcome === 'skipped-conflict'))
  const sim = applyDeps()
  await applyRules(sim, { rules: [rule({ dryRun: true })], items })
  assert.equal(sim.sent.length, 0, 'כלל ב-dry-run לא מבוצע גם כשהגלובלי פתוח')
})

test('מלאי קיים: בלי אישור נפרד — needs-approval ולא נשלח דבר; אישור צמוד ל-digest, חד-פעמי, ובידי מוסמך בלבד', async () => {
  const r = rule({ enabledAt: '2026-12-01T00:00:00Z' })
  const old = [issue({ createdAt: '2026-11-01T00:00:00Z' })]
  const d = applyDeps()
  const none = await applyRules(d, { rules: [r], items: old, mode: 'inventory' })
  assert.deepEqual([none.outcome, d.sent.length], ['needs-approval', 0])
  const preview = none.preview
  const bad = await approveInventory(d, { actor: writer, rules: [r], preview })
  assert.deepEqual([bad.ok, bad.outcome], [false, 'forbidden'])
  assert.equal((await applyRules(d, { rules: [r], items: old, mode: 'inventory' })).outcome, 'needs-approval')
  assert.equal((await approveInventory(d, { actor: maint, rules: [r], preview })).outcome, 'approved')
  // פריט נוסף = תוכנית אחרת = האישור אינו תקף
  const more = [...old, issue({ createdAt: '2026-11-02T00:00:00Z', number: 2, key: 'otzaria#2', nodeId: 'I_2' })]
  assert.equal((await applyRules(d, { rules: [r], items: more, mode: 'inventory' })).outcome, 'needs-approval')
  const applied = await applyRules(d, { rules: [r], items: old, mode: 'inventory' })
  assert.equal(applied.outcome, 'applied')
  assert.equal(d.sent.length, 1)
  assert.equal((await applyRules(d, { rules: [r], items: old, mode: 'inventory' })).outcome, 'needs-approval', 'האישור נוצל')
  assert.equal((await approveInventory(d, { actor: maint, rules: [r], preview: { ...preview, ops: [], perItem: [] } })).outcome, 'nothing_to_approve')
})

test('downstream action idempotency includes expected labels after a concurrent edit', async () => {
  const d = applyDeps()
  await applyRules(d, { rules: [rule()], items: [issue()] })
  await applyRules(d, { rules: [rule()], items: [issue({ labels: ['bug', 'new-label'] })] })
  assert.equal(d.sent.length, 2)
  assert.notEqual(d.sent[0].idempotencyKey, d.sent[1].idempotencyKey)
})

test('kill switch enabled during a batch stops subsequent writes', async () => {
  const d = applyDeps()
  d.runAction = async (body) => { d.sent.push(body); await setKillSwitch(d.store, { on: true, actor: 'admin' }); return { status: 200, body: { ok: true } } }
  const result = await applyRules(d, { rules: [rule()], items: [issue(), issue({ number: 2, key: 'otzaria#2', nodeId: 'I_2' })] })
  assert.equal(d.sent.length, 1)
  assert.equal(result.outcome, 'killed')
  assert.equal(result.results.length, 1)
})
