// מודל מיקום הדיווח לאורך העברות: אירועים כפולים, מאוחרים, חסרים, אותו מספר במאגר אחר, העברה חוזרת, סגירה/פתיחה ותגובה אחרי העברה.
// המודל הוא "אורקל" לפיילוט (52-TRANSFER-AND-DEDUPLICATION §7): מה אמור לקרות בכל תרחיש, בלי לגעת בקוד הייצור.
import test from 'node:test'
import assert from 'node:assert/strict'
import { applyLocationEvent, initialLocationState, replayLocationEvents } from './locationModel.js'

const A = { repo: 'xfer-a', number: 5, nodeId: 'I_a5' }
const B = { repo: 'xfer-b', number: 9, nodeId: 'I_b9' }
const C = { repo: 'xfer-c', number: 2, nodeId: 'I_c2' }
const mk = () => initialLocationState({ reportId: 'rep-1', location: A, at: '2026-12-01T10:00:00Z' })
const moved = (from, to, at, deliveryId) => ({ type: 'transferred', from: { repo: from.repo, number: from.number }, to, at, deliveryId })
const closed = (location, at, deliveryId, extra = {}) => ({ type: 'closed', location: { repo: location.repo, number: location.number }, at, deliveryId, ...extra })
const emails = (effects) => effects.filter((e) => e.type === 'send-closure-email')

test('העברה רגילה: המיקום מתעדכן, ההיסטוריה נשמרת, reportId נשאר, ואין סגירה ואין מייל', () => {
  const r = applyLocationEvent(mk(), moved(A, B, '2026-12-01T10:05:00Z', 'd1'))
  assert.equal(r.outcome.code, 'moved')
  assert.deepEqual(r.state.current, B)
  assert.equal(r.state.reportId, 'rep-1')
  assert.equal(r.state.status, 'open')
  assert.equal(r.state.history.length, 1)
  assert.deepEqual({ repo: r.state.history[0].repo, number: r.state.history[0].number }, { repo: 'xfer-a', number: 5 })
  assert.equal(emails(r.effects).length, 0)
})

test('אירוע כפול (אותו deliveryId): לא עושה כלום', () => {
  const s1 = applyLocationEvent(mk(), moved(A, B, '2026-12-01T10:05:00Z', 'd1')).state
  const r = applyLocationEvent(s1, moved(A, B, '2026-12-01T10:05:00Z', 'd1'))
  assert.equal(r.outcome.code, 'duplicate')
  assert.deepEqual(r.state.current, B)
  assert.equal(r.state.history.length, 1)
})

test('אותה העברה עם deliveryId אחר (משלוח חוזר של GitHub): נתפסת לפי ההשפעה, בלי היסטוריה כפולה', () => {
  const s1 = applyLocationEvent(mk(), moved(A, B, '2026-12-01T10:05:00Z', 'd1')).state
  const r = applyLocationEvent(s1, moved(A, B, '2026-12-01T10:05:00Z', 'd-redelivered'))
  assert.equal(r.outcome.code, 'late_ignored')
  assert.equal(r.state.history.length, 1)
})

test('אירוע שהגיע באיחור: סגירה במיקום הישן אחרי ההעברה — לא סוגרת ולא שולחת מייל', () => {
  const s1 = applyLocationEvent(mk(), moved(A, B, '2026-12-01T10:05:00Z', 'd1')).state
  const r = applyLocationEvent(s1, closed(A, '2026-12-01T10:04:00Z', 'd2'))
  assert.equal(r.outcome.code, 'late_ignored')
  assert.equal(r.state.status, 'open')
  assert.equal(emails(r.effects).length, 0)
})

test('אירוע שלא הגיע: סגירה במיקום חדש שלא מוכר — לא סוגרת דבר; הסנכרון (observed) מתקן ושולח מייל פעם אחת', () => {
  const r1 = applyLocationEvent(mk(), closed(B, '2026-12-01T10:20:00Z', 'd9'))
  assert.equal(r1.outcome.code, 'unrelated')
  assert.equal(r1.state.status, 'open')
  assert.equal(emails(r1.effects).length, 0)
  const r2 = applyLocationEvent(r1.state, { type: 'observed', at: '2026-12-01T10:30:00Z', location: B, state: 'closed', stateReason: 'completed' })
  assert.equal(r2.outcome.code, 'reconciled')
  assert.deepEqual(r2.state.current, B)
  assert.equal(r2.state.history.length, 1)
  assert.equal(r2.state.history[0].source, 'reconcile')
  assert.equal(r2.state.status, 'closed')
  assert.equal(emails(r2.effects).length, 1)
  // ההעברה המקורית מגיעה סוף סוף — כבר אין מה להעביר
  const r3 = applyLocationEvent(r2.state, moved(A, B, '2026-12-01T10:05:00Z', 'd1'))
  assert.equal(r3.outcome.code, 'late_ignored')
  assert.equal(r3.state.history.length, 1)
  // וסנכרון נוסף לא שולח מייל נוסף
  const r4 = applyLocationEvent(r3.state, { type: 'observed', at: '2026-12-01T10:40:00Z', location: B, state: 'closed' })
  assert.equal(emails(r4.effects).length, 0)
})

test('מספר זהה במאגר אחר: אירוע על xfer-b#5 (לא המיקום שלנו) אינו משנה את הדיווח', () => {
  const s = mk()
  for (const type of ['closed', 'reopened', 'commented']) {
    const r = applyLocationEvent(s, { type, location: { repo: 'xfer-b', number: 5 }, at: '2026-12-01T10:10:00Z', deliveryId: `x-${type}` })
    assert.equal(r.outcome.code, 'unrelated', type)
    assert.equal(r.state.status, 'open')
    assert.deepEqual(r.state.current, A)
    assert.equal(r.effects.length, 0)
  }
})

test('אחרי ההעברה: סגירה של issue אחר באותו מספר במאגר המקור הישן לא נוגעת בדיווח', () => {
  const s1 = applyLocationEvent(mk(), moved(A, B, '2026-12-01T10:05:00Z', 'd1')).state
  const r = applyLocationEvent(s1, closed({ repo: 'xfer-a', number: 5 }, '2026-12-01T10:06:00Z', 'd3'))
  assert.equal(r.outcome.code, 'late_ignored')
  assert.equal(r.state.status, 'open')
  assert.equal(emails(r.effects).length, 0)
})

test('העברה חוזרת A→B→C: שרשרת במיקום אחד נוכחי, והיסטוריה מלאה', () => {
  let s = applyLocationEvent(mk(), moved(A, B, '2026-12-01T10:05:00Z', 'd1')).state
  s = applyLocationEvent(s, moved(B, C, '2026-12-01T10:15:00Z', 'd2')).state
  assert.deepEqual(s.current, C)
  assert.deepEqual(s.history.map((h) => h.repo), ['xfer-a', 'xfer-b'])
})

test('העברה חוזרת בסדר הפוך: B→C מגיע לפני A→B — נשמר בהמתנה ומוחל מיד אחרי A→B', () => {
  const r1 = applyLocationEvent(mk(), moved(B, C, '2026-12-01T10:15:00Z', 'd2'))
  assert.equal(r1.outcome.code, 'pending')
  assert.deepEqual(r1.state.current, A)
  const r2 = applyLocationEvent(r1.state, moved(A, B, '2026-12-01T10:05:00Z', 'd1'))
  assert.deepEqual(r2.state.current, C)
  assert.equal(r2.state.pending.length, 0)
  assert.deepEqual(r2.state.history.map((h) => h.repo), ['xfer-a', 'xfer-b'])
})

test('חזרה למאגר המקורי A→B→A: משלוח חוזר ישן של A→B לא מחזיר את הדיווח ל-B', () => {
  let s = applyLocationEvent(mk(), moved(A, B, '2026-12-01T10:05:00Z', 'd1')).state
  s = applyLocationEvent(s, moved(B, { repo: 'xfer-a', number: 11, nodeId: 'I_a11' }, '2026-12-01T10:25:00Z', 'd2')).state
  assert.deepEqual({ repo: s.current.repo, number: s.current.number }, { repo: 'xfer-a', number: 11 })
  const r = applyLocationEvent(s, moved(A, B, '2026-12-01T10:05:00Z', 'd1-redelivered'))
  assert.equal(r.outcome.code, 'late_ignored')
  assert.equal(r.state.current.number, 11)
  // ומספר 5 הישן במאגר A אינו המיקום הנוכחי: סגירה עליו מתעלמת
  const c = applyLocationEvent(r.state, closed(A, '2026-12-01T10:30:00Z', 'd7'))
  assert.equal(c.outcome.code, 'late_ignored')
  assert.equal(c.state.status, 'open')
})

test('סגירה ופתיחה מחדש אחרי העברה: במיקום הנוכחי בלבד; מייל סגירה פעם אחת גם אחרי פתיחה וסגירה שוב', () => {
  const s = applyLocationEvent(mk(), moved(A, B, '2026-12-01T10:05:00Z', 'd1')).state
  let r = applyLocationEvent(s, closed(B, '2026-12-01T11:00:00Z', 'd4', { stateReason: 'completed' }))
  assert.equal(r.outcome.code, 'closed')
  assert.equal(r.state.status, 'closed')
  assert.equal(emails(r.effects).length, 1)
  r = applyLocationEvent(r.state, closed(B, '2026-12-01T11:00:00Z', 'd4'))
  assert.equal(r.outcome.code, 'duplicate')
  r = applyLocationEvent(r.state, { type: 'reopened', location: B, at: '2026-12-01T12:00:00Z', deliveryId: 'd5' })
  assert.equal(r.outcome.code, 'reopened')
  assert.equal(r.state.status, 'open')
  assert.equal(emails(r.effects).length, 0)
  r = applyLocationEvent(r.state, closed(B, '2026-12-01T13:00:00Z', 'd6', { stateReason: 'completed' }))
  assert.equal(r.state.status, 'closed')
  assert.equal(emails(r.effects).length, 0, 'כבר נשלח')
})

test('סגירה שאינה completed (לא מתוכנן / כפילות) — לא נשלח מייל "תוקן"', () => {
  const s = applyLocationEvent(mk(), moved(A, B, '2026-12-01T10:05:00Z', 'd1')).state
  const r = applyLocationEvent(s, closed(B, '2026-12-01T11:00:00Z', 'd4', { stateReason: 'not_planned' }))
  assert.equal(r.state.status, 'closed')
  assert.equal(emails(r.effects).length, 0)
})

test('תגובה אחרי העברה: במיקום הנוכחי מנותבת לדיווח, במיקום הישן מתעלמים', () => {
  const s = applyLocationEvent(mk(), moved(A, B, '2026-12-01T10:05:00Z', 'd1')).state
  const ok = applyLocationEvent(s, { type: 'commented', location: B, at: '2026-12-01T10:30:00Z', deliveryId: 'd8' })
  assert.equal(ok.outcome.code, 'comment_applied')
  assert.deepEqual(ok.effects.map((e) => e.type), ['route-comment'])
  const old = applyLocationEvent(s, { type: 'commented', location: A, at: '2026-12-01T10:31:00Z', deliveryId: 'd9' })
  assert.equal(old.outcome.code, 'late_ignored')
  assert.equal(old.effects.length, 0)
})

test('אירוע על ה-issue שלנו לפי nodeId במיקום שעוד לא נקלט: מבקש סנכרון ולא סוגר', () => {
  const r = applyLocationEvent(mk(), { type: 'closed', location: { repo: 'xfer-b', number: 9 }, nodeId: 'I_a5', at: '2026-12-01T10:20:00Z', deliveryId: 'd9' })
  assert.equal(r.outcome.code, 'needs_reconcile')
  assert.equal(r.state.status, 'open')
  assert.equal(r.state.reconcileRequested, true)
  assert.equal(emails(r.effects).length, 0)
})

test('אותה תוצאה בכל סדר הגעה של שלושה אירועים (העברה, העברה, סגירה)', () => {
  const evs = [
    moved(A, B, '2026-12-01T10:05:00Z', 'd1'),
    moved(B, C, '2026-12-01T10:15:00Z', 'd2'),
    closed(C, '2026-12-01T10:20:00Z', 'd3', { stateReason: 'completed' }),
  ]
  const perms = [[0, 1, 2], [1, 0, 2], [0, 2, 1], [1, 2, 0], [2, 0, 1], [2, 1, 0]]
  const finals = perms.map((p) => replayLocationEvents(mk(), p.map((i) => evs[i])))
  for (const f of finals) {
    assert.deepEqual(f.state.current, C)
    assert.deepEqual(f.state.history.map((h) => h.repo), ['xfer-a', 'xfer-b'])
  }
  // סגירה שהקדימה את ההעברה לא נקלטה (unrelated); הסנכרון הבא משלים אותה, ומייל אחד בדיוק
  for (const f of finals) {
    const settled = applyLocationEvent(f.state, { type: 'observed', at: '2026-12-01T11:00:00Z', location: C, state: 'closed', stateReason: 'completed' })
    assert.equal(settled.state.status, 'closed')
    const total = f.effects.concat(settled.effects)
    assert.equal(emails(total).length, 1)
  }
})
