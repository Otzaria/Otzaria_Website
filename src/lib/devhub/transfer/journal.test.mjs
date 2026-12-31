// יומן ריצה לפעולות רב-צעדיות (שכפול, פיצול): ניסיון חוזר בטוח, התאוששות מכישלון חלקי, בלי יצירה כפולה ובלי יתומים.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryStore } from '../automation/store.js'
import { abandonRun, loadRun, runSteps } from './journal.js'

const mkStore = (clock = { t: Date.parse('2026-12-07T10:00:00Z') }) => ({ store: createMemoryStore({ now: () => clock.t }), clock })
const base = (store, clock) => ({ store, runKey: 'run-1', kind: 'split', planHash: 'h1', now: () => clock.t, owner: 'p1' })

test('כל הצעדים לפי הסדר; ריצה חוזרת עם אותו מפתח מחזירה replayed בלי לבצע דבר', async () => {
  const { store, clock } = mkStore()
  const calls = []
  const steps = [
    { id: 'a', perform: async () => { calls.push('a'); return { n: 1 } } },
    { id: 'b', dependsOn: ['a'], perform: async (ctx) => { calls.push('b'); return { from: ctx.results.a.n } } },
  ]
  const r1 = await runSteps({ ...base(store, clock), steps })
  assert.equal(r1.state, 'done')
  assert.deepEqual(r1.results.b, { from: 1 })
  const r2 = await runSteps({ ...base(store, clock), steps })
  assert.equal(r2.state, 'replayed')
  assert.deepEqual(calls, ['a', 'b'])
})

test('כישלון חלקי: הצעד שנכשל והתלויים בו נשארים; הבלתי-תלויים מתבצעים; המשך מבצע רק את החסר', async () => {
  const { store, clock } = mkStore()
  const calls = []
  let failB = true
  const steps = [
    { id: 'create-a', perform: async () => { calls.push('create-a'); return { id: 1 } } },
    { id: 'create-b', perform: async () => { calls.push('create-b'); if (failB) throw Object.assign(new Error('Validation Failed'), { status: 422 }); return { id: 2 } } },
    { id: 'create-c', perform: async () => { calls.push('create-c'); return { id: 3 } } },
    { id: 'attach-b', dependsOn: ['create-b'], perform: async () => { calls.push('attach-b'); return {} } },
    { id: 'attach-a', dependsOn: ['create-a'], perform: async () => { calls.push('attach-a'); return {} } },
  ]
  const r1 = await runSteps({ ...base(store, clock), steps })
  assert.equal(r1.state, 'partial')
  assert.equal(r1.run.steps['create-b'].status, 'failed')
  assert.equal(r1.run.steps['attach-b'].status, 'pending')
  assert.deepEqual(calls, ['create-a', 'create-b', 'create-c', 'attach-a'])
  failB = false
  clock.t += 6 * 60_000
  const r2 = await runSteps({ ...base(store, clock), steps })
  assert.equal(r2.state, 'done')
  assert.deepEqual(calls, ['create-a', 'create-b', 'create-c', 'attach-a', 'create-b', 'attach-b'], 'create-a ו-create-c לא חזרו')
})

test('כישלון לא-ודאי (רשת) אחרי שהכתיבה בוצעה: ההמשך מחפש קודם (recover) ולא יוצר שוב', async () => {
  const { store, clock } = mkStore()
  const created = []
  const steps = [{
    id: 'create-a',
    perform: async () => { created.push('x'); throw Object.assign(new Error('socket hang up'), { status: 0 }) },
    recover: async () => (created.length ? { found: true, result: { id: 'recovered' } } : { found: false }),
  }]
  const r1 = await runSteps({ ...base(store, clock), steps })
  assert.equal(r1.state, 'partial')
  assert.equal(r1.run.steps['create-a'].status, 'unknown')
  clock.t += 6 * 60_000
  const r2 = await runSteps({ ...base(store, clock), steps })
  assert.equal(r2.state, 'done')
  assert.deepEqual(r2.results['create-a'], { id: 'recovered' })
  assert.equal(created.length, 1)
})

test('התאוששות שמוצאת שלא נוצר דבר: מבצעים פעם אחת', async () => {
  const { store, clock } = mkStore()
  let attempts = 0
  const steps = [{
    id: 'create-a',
    perform: async () => { attempts += 1; if (attempts === 1) throw Object.assign(new Error('timeout'), { status: 0 }); return { id: 'new' } },
    recover: async () => ({ found: false }),
  }]
  await runSteps({ ...base(store, clock), steps })
  clock.t += 6 * 60_000
  const r = await runSteps({ ...base(store, clock), steps })
  assert.equal(r.state, 'done')
  assert.equal(attempts, 2)
})

test('תהליך שקרס באמצע צעד (נשאר inflight): ההמשך משתמש ב-recover; בלי recover — לא מבצע שוב (נדרשת בדיקה ידנית)', async () => {
  const { store, clock } = mkStore()
  await store.insertIfAbsent('transfer-run', 'run-1', {
    kind: 'split', planHash: 'h1', status: 'running', lease: { owner: 'dead', until: new Date(clock.t - 1000).toISOString() },
    steps: { 'create-a': { status: 'inflight', attempts: 1 } },
  })
  let performed = 0
  const noRecover = [{ id: 'create-a', perform: async () => { performed += 1; return {} } }]
  const r1 = await runSteps({ ...base(store, clock), steps: noRecover })
  assert.equal(r1.state, 'partial')
  assert.equal(performed, 0)
  assert.equal(r1.run.steps['create-a'].status, 'unknown')
  assert.deepEqual(r1.needsManual, ['create-a'])
  const withRecover = [{ id: 'create-a', perform: async () => { performed += 1; return {} }, recover: async () => ({ found: true, result: { id: 7 } }) }]
  clock.t += 6 * 60_000
  const r2 = await runSteps({ ...base(store, clock), steps: withRecover })
  assert.equal(r2.state, 'done')
  assert.equal(performed, 0)
})

test('צעד בטוח לניסיון חוזר (safeToRetry) שנתקע בלי recover — מבוצע שוב', async () => {
  const { store, clock } = mkStore()
  await store.insertIfAbsent('transfer-run', 'run-1', { kind: 'split', planHash: 'h1', status: 'running', lease: null, steps: { s: { status: 'inflight', attempts: 1 } } })
  let performed = 0
  const r = await runSteps({ ...base(store, clock), steps: [{ id: 's', safeToRetry: true, perform: async () => { performed += 1; return {} } }] })
  assert.equal(r.state, 'done')
  assert.equal(performed, 1)
})

test('שתי ריצות במקביל: אחת מבצעת והשנייה in_progress; הצעד מתבצע פעם אחת', async () => {
  const { store, clock } = mkStore()
  let performed = 0
  let release
  const gate = new Promise((res) => { release = res })
  const steps = [{ id: 'a', perform: async () => { performed += 1; await gate; return { ok: true } } }]
  const p1 = runSteps({ ...base(store, clock), owner: 'p1', steps })
  await new Promise((r) => setImmediate(r))
  const second = await runSteps({ ...base(store, clock), owner: 'p2', steps })
  assert.equal(second.state, 'in_progress')
  release()
  assert.equal((await p1).state, 'done')
  assert.equal(performed, 1)
})

test('אותו מפתח עם תוכנית אחרת: conflict, ושום דבר לא מתבצע', async () => {
  const { store, clock } = mkStore()
  await runSteps({ ...base(store, clock), steps: [{ id: 'a', perform: async () => ({}) }] })
  let performed = 0
  const r = await runSteps({ ...base(store, clock), planHash: 'other', steps: [{ id: 'a', perform: async () => { performed += 1 } }] })
  assert.equal(r.state, 'conflict')
  assert.equal(performed, 0)
})

test('תפוגת lease: תהליך שקרס משחרר את הריצה אחרי הזמן; לפני כן — in_progress', async () => {
  const { store, clock } = mkStore()
  await store.insertIfAbsent('transfer-run', 'run-1', { kind: 'split', planHash: 'h1', status: 'running', lease: { owner: 'dead', until: new Date(clock.t + 60_000).toISOString() }, steps: {} })
  const early = await runSteps({ ...base(store, clock), steps: [{ id: 'a', perform: async () => ({}) }] })
  assert.equal(early.state, 'in_progress')
  clock.t += 2 * 60_000
  const later = await runSteps({ ...base(store, clock), steps: [{ id: 'a', perform: async () => ({}) }] })
  assert.equal(later.state, 'done')
})

test('abandonRun: מסמן ויתור, מחזיר את מה שנוצר (לטיפול ידני), ומונע המשך', async () => {
  const { store, clock } = mkStore()
  const steps = [
    { id: 'a', perform: async () => ({ number: 4 }) },
    { id: 'b', perform: async () => { throw Object.assign(new Error('nope'), { status: 422 }) } },
  ]
  await runSteps({ ...base(store, clock), steps })
  const ab = await abandonRun({ store, runKey: 'run-1', now: () => clock.t })
  assert.equal(ab.ok, true)
  assert.deepEqual(ab.created, [{ id: 'a', result: { number: 4 } }])
  const again = await runSteps({ ...base(store, clock), steps })
  assert.equal(again.state, 'abandoned')
  assert.equal((await loadRun({ store, runKey: 'run-1' })).status, 'abandoned')
})

test('abandon during an in-flight step stops later writes and cannot be overwritten by the old worker', async () => {
  const { store, clock } = mkStore()
  let release
  const gate = new Promise((resolve) => { release = resolve })
  let laterWrites = 0
  const pending = runSteps({ ...base(store, clock), steps: [
    { id: 'a', perform: async () => { await gate; return { number: 7 } } },
    { id: 'b', perform: async () => { laterWrites++; return {} } },
  ] })
  await new Promise((resolve) => setImmediate(resolve))
  await abandonRun({ store, runKey: 'run-1', now: () => clock.t })
  release()
  assert.equal((await pending).state, 'abandoned')
  assert.equal(laterWrites, 0)
  assert.equal((await loadRun({ store, runKey: 'run-1' })).status, 'abandoned')
})

test('a worker that loses its lease cannot overwrite a newer recovered result or run more steps', async () => {
  const { store, clock } = mkStore()
  let release
  const gate = new Promise((resolve) => { release = resolve })
  let staleWrites = 0
  const first = runSteps({ ...base(store, clock), steps: [
    { id: 'a', perform: async () => { await gate; return { number: 1 } } },
    { id: 'b', perform: async () => { staleWrites++; return {} } },
  ] })
  await new Promise((resolve) => setImmediate(resolve))
  clock.t += 6 * 60_000
  const next = await runSteps({ ...base(store, clock), steps: [
    { id: 'a', perform: async () => { throw new Error('must recover') }, recover: async () => ({ found: true, result: { number: 2 } }) },
    { id: 'b', perform: async () => ({}) },
  ] })
  assert.equal(next.state, 'done')
  release()
  await first
  assert.equal(staleWrites, 0)
  assert.equal((await loadRun({ store, runKey: 'run-1' })).steps.a.result.number, 2)
})

test('shouldAbort: נבדק לפני כל צעד; true עוצר, הריצה נשמרת partial עם aborted, וההמשך משלים רק את החסר', async () => {
  const { store, clock } = mkStore()
  const calls = []
  let stop = false
  const steps = [
    { id: 'a', perform: async () => { calls.push('a'); stop = true; return { n: 1 } } },
    { id: 'b', perform: async () => { calls.push('b'); return { n: 2 } } },
  ]
  const r1 = await runSteps({ ...base(store, clock), steps, shouldAbort: () => stop })
  assert.equal(r1.state, 'partial')
  assert.equal(r1.aborted, true)
  assert.deepEqual(calls, ['a'])
  assert.equal(r1.run.lease, null, 'ההשכרה שוחררה')
  stop = false
  const r2 = await runSteps({ ...base(store, clock), steps, shouldAbort: () => stop })
  assert.equal(r2.state, 'done')
  assert.deepEqual(calls, ['a', 'b'])
})
