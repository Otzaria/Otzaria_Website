/**
 * ממשק האחסון, idempotency, תיוג מקור אירוע ומתג כיבוי — על כפיל הזיכרון עם backing משותף (מדמה כמה תהליכים והפעלה
 * מחדש). אותן בדיקות רצות גם מול MongoDB אמיתי ב-storage.int.test.mjs. הרצה: node --test src/lib/devhub/automation/storage.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryStore } from './store.js'
import { createIdempotentRunner, stableStringify } from './idempotent.js'
import { classifyEvent, getManualDecision, handleFieldEvent, isKilled, recordOwnWrite, setKillSwitch } from './loopGuard.js'
import { writeAudit, sanitizeAuditEntry } from './audit.js'

const silent = { info() {}, warn() {} }

test('store: insertIfAbsent אטומי בין מופעים, replaceIfVersion מזהה גרסה ישנה, פג תוקף = נעדר', async () => {
  let t = 1_000_000
  const backing = new Map()
  const a = createMemoryStore({ backing, now: () => t })
  const b = createMemoryStore({ backing, now: () => t })
  const [r1, r2] = await Promise.all([a.insertIfAbsent('claims', 'k', { by: 'a' }), b.insertIfAbsent('claims', 'k', { by: 'b' })])
  assert.deepEqual([r1.inserted, r2.inserted].sort(), [false, true])
  const rec = await a.get('claims', 'k')
  assert.equal(rec.version, 1)
  const ok = await a.replaceIfVersion('claims', 'k', 1, { by: 'a', v: 2 })
  assert.equal(ok.ok, true)
  const stale = await b.replaceIfVersion('claims', 'k', 1, { by: 'b' })
  assert.equal(stale.ok, false)
  assert.equal(stale.record.version, 2, 'מחזיר את הרשומה הנוכחית')
  await a.insertIfAbsent('claims', 'ttl', { x: 1 }, { ttlMs: 1000 })
  t += 1001
  assert.equal(await b.get('claims', 'ttl'), null)
  assert.equal((await b.insertIfAbsent('claims', 'ttl', { x: 2 })).inserted, true, 'אחרי פקיעה אפשר להוסיף שוב')
})

test('store: ערכים משוכפלים (שינוי מבחוץ לא משנה את המסד), מרחב ומפתח לא תקינים נדחים, append/list ממוין', async () => {
  const s = createMemoryStore()
  const value = { list: [1] }
  await s.insertIfAbsent('rules', 'r', value)
  value.list.push(2)
  const got = await s.get('rules', 'r')
  assert.deepEqual(got.value.list, [1])
  got.value.list.push(9)
  assert.deepEqual((await s.get('rules', 'r')).value.list, [1])
  await assert.rejects(() => s.get('Bad NS', 'x'), TypeError)
  await assert.rejects(() => s.get('rules', ''), TypeError)
  for (let i = 0; i < 3; i += 1) await s.append('audit', { i })
  assert.deepEqual((await s.list('audit', { limit: 10 })).map((r) => r.value.i), [2, 1, 0])
})

test('idempotency: תהליך שני רואה in_progress, אחרי סיום replay גם מ"תהליך חדש", שינוי קלט — conflict, ואין כפילות ביצוע', async () => {
  const backing = new Map()
  const p1 = createIdempotentRunner({ store: createMemoryStore({ backing }) })
  const p2 = createIdempotentRunner({ store: createMemoryStore({ backing }) })
  let calls = 0, release
  const gate = new Promise((r) => { release = r })
  const first = p1.run('user:key-secret-1', { a: 1, b: 2 }, async () => { calls += 1; await gate; return { ok: true } })
  await Promise.resolve()
  assert.equal((await p2.run('user:key-secret-1', { b: 2, a: 1 }, async () => { calls += 1; return { ok: true } })).state, 'in_progress')
  release()
  assert.equal((await first).state, 'executed')
  // "הפעלה מחדש": runner חדש לגמרי על אותו backing
  const restarted = createIdempotentRunner({ store: createMemoryStore({ backing }) })
  const replay = await restarted.run('user:key-secret-1', { a: 1, b: 2 }, async () => { calls += 1; return { ok: false } })
  assert.equal(replay.state, 'replayed')
  assert.deepEqual(replay.result, { ok: true })
  assert.equal((await restarted.run('user:key-secret-1', { a: 1, b: 3 }, async () => ({}))).state, 'conflict')
  assert.equal(calls, 1)
  assert.ok(![...backing.keys()].some((k) => k.includes('key-secret')), 'רק hash של המפתח נשמר')
})

test('idempotency: כישלון בלתי-ודאי ו-pending שננטש לעולם לא הופכים לרשות לכתוב שוב; הצלחה פגה אחרי ה-TTL', async () => {
  let t = Date.now()
  const backing = new Map()
  const mk = () => createIdempotentRunner({ store: createMemoryStore({ backing, now: () => t }), ttlMs: 1000 })
  let calls = 0
  assert.equal((await mk().run('k-unknown', 'x', async () => { calls += 1; throw new Error('network') })).state, 'unknown')
  t += 7 * 24 * 3600_000
  assert.equal((await mk().run('k-unknown', 'x', async () => { calls += 1; return {} })).state, 'unknown')
  assert.equal(calls, 1)
  assert.equal((await mk().run('k-uncertain', 'x', async () => ({ uncertain: true }))).state, 'executed')
  assert.equal((await mk().run('k-uncertain', 'x', async () => ({}))).state, 'unknown', 'תוצאה לא-ודאית נשארת חסומה')
  // pending שננטש (תהליך שקרס): נשאר in_progress גם אחרי זמן רב
  await createMemoryStore({ backing, now: () => t }).insertIfAbsent('idempotency', (await import('./idempotent.js')).sha256('k-crashed'), { fp: (await import('./idempotent.js')).sha256(stableStringify('x')), status: 'pending' })
  t += 30 * 24 * 3600_000
  assert.equal((await mk().run('k-crashed', 'x', async () => ({}))).state, 'in_progress')
  let done = 0
  await mk().run('k-ok', 'x', async () => { done += 1; return {} })
  t += 1001
  await mk().run('k-ok', 'x', async () => { done += 1; return {} })
  assert.equal(done, 2, 'חלון הניסיון-חוזר מוגבל, לא exactly-once')
})

test('תיוג מקור: הד של כתיבת האוטומציה מזוהה גם אחרי הפעלה מחדש ובין מופעים; שינוי אחר או אחרי החלון — חיצוני', async () => {
  let t = Date.parse('2026-12-06T10:00:00Z')
  const backing = new Map()
  const a = createMemoryStore({ backing, now: () => t })
  await recordOwnWrite(a, { nodeId: 'I_1', field: 'projectStatus', value: 'בעבודה', now: () => t })
  const other = createMemoryStore({ backing, now: () => t })
  assert.equal((await classifyEvent(other, { nodeId: 'I_1', field: 'projectStatus', value: 'בעבודה', actor: 'someone', at: new Date(t + 5000).toISOString() })).origin, 'automation')
  assert.equal((await classifyEvent(other, { nodeId: 'I_1', field: 'projectStatus', value: 'בסקירה', actor: 'someone' })).origin, 'external', 'ערך אחר')
  assert.equal((await classifyEvent(other, { nodeId: 'I_1', field: 'projectStatus', value: 'בעבודה', at: new Date(t - 3600_000).toISOString() })).origin, 'external', 'אירוע שקדם לכתיבה')
  assert.equal((await classifyEvent(other, { nodeId: 'I_2', field: 'projectStatus', value: 'בעבודה' })).origin, 'external', 'פריט אחר')
  assert.equal((await classifyEvent(other, { nodeId: 'I_9', field: 'x', value: 1, actor: 'OtzariaBot' }, { automationLogins: ['otzariabot'] })).origin, 'automation', 'לפי חשבון האוטומציה')
  t += 25 * 3600_000
  assert.equal((await classifyEvent(other, { nodeId: 'I_1', field: 'projectStatus', value: 'בעבודה' })).origin, 'external', 'אחרי חלון ההד')
})

test('החלטה ידנית של מתחזק נרשמת רק מאירוע חיצוני של מתחזק; הד או משתמש רגיל — לא', async () => {
  const store = createMemoryStore()
  const isMaintainer = async (login) => login === 'maint'
  await recordOwnWrite(store, { nodeId: 'I_1', field: 'projectStatus', value: 'בעבודה' })
  assert.equal((await handleFieldEvent(store, { nodeId: 'I_1', field: 'projectStatus', value: 'בעבודה', actor: 'maint' }, { isMaintainer })).action, 'ignored-echo')
  assert.equal(await getManualDecision(store, 'I_1', 'projectStatus'), null)
  assert.equal((await handleFieldEvent(store, { nodeId: 'I_1', field: 'projectStatus', value: 'ממתין לסיווג', actor: 'random' }, { isMaintainer })).action, 'external-noted')
  assert.equal(await getManualDecision(store, 'I_1', 'projectStatus'), null)
  assert.equal((await handleFieldEvent(store, { nodeId: 'I_1', field: 'projectStatus', value: 'ממתין לסיווג', actor: 'maint' }, { isMaintainer })).action, 'manual-recorded')
  assert.equal((await getManualDecision(store, 'I_1', 'projectStatus')).actor, 'maint')
})

test('מתג כיבוי: env, store (משותף בין מופעים), ו-fail-closed כשאי אפשר לקרוא את ה-store', async () => {
  const backing = new Map()
  const a = createMemoryStore({ backing })
  const b = createMemoryStore({ backing })
  assert.deepEqual(await isKilled({ env: {}, store: a }), { killed: false, reason: null })
  assert.equal((await isKilled({ env: { DEVELOPER_HUB_AUTOMATION_KILL: '1' }, store: a })).reason, 'env')
  await setKillSwitch(a, { on: true, actor: 'admin' })
  assert.equal((await isKilled({ env: {}, store: b })).reason, 'store')
  await setKillSwitch(b, { on: false, actor: 'admin' })
  assert.equal((await isKilled({ env: {}, store: a })).killed, false)
  const broken = { get: async () => { throw new Error('mongo down') } }
  assert.deepEqual(await isKilled({ env: {}, store: broken }), { killed: true, reason: 'unverifiable' })
})

test('יומן: רק מפתחות מוכרים נשמרים; כישלון בכתיבה מדווח ולא נבלע', async () => {
  const store = createMemoryStore()
  assert.deepEqual(sanitizeAuditEntry({ kind: 'x', token: 'ghp_secret', detail: { a: 1 } }), { kind: 'x', detail: { a: 1 } })
  assert.equal((await writeAudit({ store, logger: silent }, { kind: 'x', token: 'ghp_secret' })).ok, true)
  assert.ok(!JSON.stringify(await store.list('audit')).includes('ghp_secret'))
  const warns = []
  const res = await writeAudit({ store: { append: async () => { throw new Error('down') }, }, logger: { info() {}, warn: (...a) => warns.push(a) } }, { kind: 'x' })
  assert.equal(res.ok, false)
  assert.equal(warns.length, 1)
})
