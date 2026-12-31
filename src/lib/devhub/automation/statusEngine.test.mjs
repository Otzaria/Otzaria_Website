/**
 * הרצת מנוע ההתקדמות (statusEngine.js): מתגים, מתג כיבוי, dry-run, החלטה ידנית, idempotency בין תהליכים והפעלה מחדש,
 * מניעת לולאות (הד של האוטומציה), ואי-פליטה של מעבר סגירה. הכול על כפיל זיכרון ו-writer מדומה — אין רשת.
 * הרצה: node --test src/lib/devhub/automation/statusEngine.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryStore } from './store.js'
import { createActionsStatusWriter, runStatusEngine, shouldRecomputeOnEvent, transitionToAction } from './statusEngine.js'
import { setKillSwitch } from './loopGuard.js'

const ON = { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_AUTOMATION_ENABLED: '1', DEVELOPER_HUB_AUTOMATION_STATUS: '1', DEVELOPER_HUB_AUTOMATION_DRY_RUN: '0' }
const silent = { info() {}, warn() {} }
const facts = (o = {}) => ({
  key: 'otzaria#7', nodeId: 'I_7', state: 'open', stateReason: null, assignees: [], triaged: true, awaitingInfo: false,
  current: { nativeStatus: null, projectStatus: 'ממתין לסיווג' }, capabilities: { nativeStatuses: false },
  prs: [{ key: 'otzaria#10', state: 'open', merged: false, draft: true, stage: 'draft', closes: [] }], subIssues: null, blockedBy: [], release: null, manual: null, ...o,
})
function writer(over = {}) {
  const calls = []
  return { calls, async applyTransition(t, f) { calls.push([t.field, t.from, t.to, f.key]); return over.result ?? { ok: true } } }
}
const run = (extra) => runStatusEngine({ facts: facts(), env: ON, logger: silent, ...extra })

test('כבוי כברירת מחדל: בלי מתגים — disabled, בלי נגיעה ב-store וב-writer', async () => {
  const store = createMemoryStore()
  const w = writer()
  for (const env of [{}, { DEVELOPER_HUB_ENABLED: '1' }, { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_AUTOMATION_ENABLED: '1' }, { ...ON, DEVELOPER_HUB_AUTOMATION_STATUS: '' }]) {
    assert.equal((await run({ store, writer: w, env })).outcome, 'disabled')
  }
  assert.equal(w.calls.length, 0)
  assert.equal((await store.list('audit')).length, 0)
})

test('dry-run הוא ברירת המחדל: מחזיר תוכנית, רושם ביומן, ולא כותב ולא צורך מפתח idempotency', async () => {
  const store = createMemoryStore()
  const w = writer()
  const env = { ...ON }
  delete env.DEVELOPER_HUB_AUTOMATION_DRY_RUN
  const r = await run({ store, writer: w, env })
  assert.equal(r.outcome, 'dry-run')
  assert.deepEqual(r.transitions.map((t) => t.to), ['בעבודה'])
  assert.equal(w.calls.length, 0)
  assert.equal((await store.list('engine-idem')).length, 0)
  assert.equal((await store.list('audit'))[0].value.outcome, 'dry-run')
  assert.equal((await run({ store, writer: null })).outcome, 'dry-run', 'בלי writer — תמיד dry-run')
})

test('כתיבה: מבוצעת פעם אחת; הרצה חוזרת מ"תהליך אחר" או אחרי הפעלה מחדש על אותן עובדות — duplicate בלי כתיבה נוספת', async () => {
  const backing = new Map()
  const w = writer()
  const r1 = await run({ store: createMemoryStore({ backing }), writer: w })
  assert.equal(r1.outcome, 'applied')
  assert.deepEqual(w.calls, [['project', 'ממתין לסיווג', 'בעבודה', 'otzaria#7']])
  const r2 = await run({ store: createMemoryStore({ backing }), writer: w })
  assert.equal(r2.outcome, 'duplicate')
  assert.equal(w.calls.length, 1)
  // עובדות אחרות (הסטטוס כבר השתנה) — אין מה לעשות
  const r3 = await run({ store: createMemoryStore({ backing }), writer: w, facts: facts({ current: { nativeStatus: null, projectStatus: 'בעבודה' } }) })
  assert.equal(r3.outcome, 'noop')
})

test('שני תהליכים במקביל על אותן עובדות — כתיבה אחת בלבד', async () => {
  const backing = new Map()
  const w = writer()
  const results = await Promise.all([run({ store: createMemoryStore({ backing }), writer: w }), run({ store: createMemoryStore({ backing }), writer: w })])
  assert.equal(w.calls.length, 1)
  assert.deepEqual(results.map((r) => r.outcome).sort(), ['applied', 'duplicate'])
})

test('מתג כיבוי (env או store) עוצר הכול לפני חישוב וכתיבה; store שאי אפשר לקרוא — נעצר', async () => {
  const store = createMemoryStore()
  const w = writer()
  assert.equal((await run({ store, writer: w, env: { ...ON, DEVELOPER_HUB_AUTOMATION_KILL: '1' } })).outcome, 'killed')
  await setKillSwitch(store, { on: true, actor: 'admin' })
  const r = await run({ store, writer: w })
  assert.equal(r.outcome, 'killed')
  assert.equal(r.reason, 'store')
  assert.equal((await run({ store: { get: async () => { throw new Error('down') }, append: async () => {} }, writer: w })).reason, 'unverifiable')
  assert.equal(w.calls.length, 0)
})

test('החלטה ידנית של מתחזק: protected, בלי כתיבה, עם רישום ביומן', async () => {
  const store = createMemoryStore()
  const w = writer()
  const r = await run({ store, writer: w, facts: facts({ manual: { status: 'ממתין לסיווג', actor: 'maint', at: 't' } }) })
  assert.equal(r.outcome, 'protected')
  assert.equal(w.calls.length, 0)
  assert.ok((await store.list('audit')).some((a) => a.value.outcome === 'protected'))
})

test('לולאה: הכתיבה של המנוע מתועדת כמקור "אוטומציה", ולכן אירוע ההד אינו מעורר חישוב; שינוי של אדם — כן', async () => {
  const store = createMemoryStore()
  await run({ store, writer: writer() })
  const echo = await shouldRecomputeOnEvent(store, { nodeId: 'I_7', field: 'projectStatus', value: 'בעבודה', actor: 'someone' })
  assert.deepEqual([echo.recompute, echo.origin], [false, 'automation'])
  const human = await shouldRecomputeOnEvent(store, { nodeId: 'I_7', field: 'projectStatus', value: 'ממתין לסיווג', actor: 'maint' })
  assert.deepEqual([human.recompute, human.origin], [true, 'external'])
})

test('סגירה: הצעת סגירה מתועדת אך לעולם לא נכתבת — גם כש-PR מוזג וגם כשה-writer זמין', async () => {
  const store = createMemoryStore()
  const w = writer()
  const merged = facts({ capabilities: { nativeStatuses: true }, current: { nativeStatus: 'In review', projectStatus: 'בסקירה' }, prs: [{ key: 'otzaria#10', state: 'closed', merged: true, draft: false, stage: 'merged', closes: [] }] })
  const r = await run({ store, writer: w, facts: merged })
  assert.equal(r.outcome, 'noop')
  assert.equal(r.proposals[0].target, 'DONE')
  assert.equal(w.calls.length, 0)
  assert.ok((await store.list('audit')).some((a) => a.value.outcome === 'proposal'))
})

test('כשל כתיבה: error ללא duplicate שקט; תוצאה לא-ודאית נשארת חסומה לניסיון חוזר', async () => {
  const backing = new Map()
  const w = writer({ result: { ok: false, uncertain: true, error: 'github_unavailable' } })
  assert.equal((await run({ store: createMemoryStore({ backing }), writer: w })).outcome, 'error')
  const again = await run({ store: createMemoryStore({ backing }), writer: w })
  assert.equal(again.outcome, 'error')
  assert.equal(w.calls.length, 1, 'לא נשלחה כתיבה שנייה אחרי תוצאה לא-ודאית')
})

test('writer של #330: רק מעבר Status של לוח העבודה, עם expected ומפתח בקשה תקין; סטטוס מובנה לא נתמך', async () => {
  assert.deepEqual(transitionToAction({ field: 'project', from: 'ממתין לסיווג', to: 'בעבודה' }, { repo: 'otzaria', number: 7 }), { action: 'set-status', repo: 'otzaria', number: 7, value: 'בעבודה', expected: 'ממתין לסיווג' })
  assert.equal(transitionToAction({ field: 'native', from: null, to: 'In progress' }, { repo: 'otzaria', number: 7 }), null)
  const sent = []
  const w = createActionsStatusWriter(async (body) => { sent.push(body); return { status: 200, body: { ok: true, result: 'dry-run' } } })
  const res = await w.applyTransition({ field: 'project', from: null, to: 'בעבודה' }, { key: 'otzaria#7', nodeId: 'I_7' })
  assert.equal(res.ok, true)
  assert.match(sent[0].idempotencyKey, /^[A-Za-z0-9_-]{8,100}$/)
  assert.equal((await w.applyTransition({ field: 'native', to: 'Todo' }, { key: 'otzaria#7' })).error, 'native_unsupported')
  const conflict = createActionsStatusWriter(async () => ({ status: 409, body: { ok: false, error: 'conflict' } }))
  assert.equal((await conflict.applyTransition({ field: 'project', from: 'x', to: 'בעבודה' }, { key: 'otzaria#7' })).ok, false)
})

test('action idempotency distinguishes changed source and facts for the same destination', async () => {
  const bodies = []
  const w = createActionsStatusWriter(async (body) => { bodies.push(body); return { status: 200, body: { ok: true } } })
  const t = { field: 'project', from: 'one', to: 'בעבודה' }
  await w.applyTransition(t, facts())
  await w.applyTransition(t, facts())
  await w.applyTransition({ ...t, from: 'two' }, facts())
  await w.applyTransition(t, facts({ assignees: ['dev'] }))
  assert.equal(bodies[0].idempotencyKey, bodies[1].idempotencyKey)
  assert.notEqual(bodies[0].idempotencyKey, bodies[2].idempotencyKey)
  assert.notEqual(bodies[0].idempotencyKey, bodies[3].idempotencyKey)
})

test('kill switch enabled by the first transition stops later status writes', async () => {
  const store = createMemoryStore()
  const calls = []
  const w = { async applyTransition(t) {
    calls.push(t)
    await setKillSwitch(store, { on: true, actor: 'admin' })
    return { ok: true }
  } }
  const result = await run({ store, writer: w, facts: facts({ capabilities: { nativeStatuses: true } }) })
  assert.equal(result.transitions.length, 2)
  assert.equal(calls.length, 1)
  assert.equal(result.outcome, 'killed')
  assert.equal(result.results.length, 1)
})
