import test from 'node:test'
import assert from 'node:assert/strict'
import { validateLimitPatch, limitSnapshot, parseAuditQuery, escapeRegex, AUDIT_PAGE_SIZE, USER_LIMITS } from './adminUsers.js'

test('validateLimitPatch: עדכון חלקי; null = ברירת מחדל; הערה נחתכת מרווחים', () => {
  assert.deepEqual(validateLimitPatch({ sessionLimitUsd: 1.234, weeklyLimitUsd: null, blocked: true, note: ' בדיקה ' }), {
    ok: true,
    set: { sessionLimitUsd: 1.23, weeklyLimitUsd: null, blocked: true, note: 'בדיקה' },
  })
  assert.deepEqual(validateLimitPatch({ blocked: false }), { ok: true, set: { blocked: false } })
})

test('validateLimitPatch: ערכים לא תקינים', () => {
  assert.match(validateLimitPatch({ sessionLimitUsd: -1 }).error, /מכסת הסשן/)
  assert.match(validateLimitPatch({ weeklyLimitUsd: USER_LIMITS.weeklyUsd + 1 }).error, /השבועית/)
  assert.match(validateLimitPatch({ sessionLimitUsd: '5' }).error, /מכסת הסשן/)
  assert.match(validateLimitPatch({ blocked: 'yes' }).error, /החסימה/)
  assert.match(validateLimitPatch({ note: 'א'.repeat(USER_LIMITS.note + 1) }).error, /ארוכה מדי/)
  assert.match(validateLimitPatch({ sessionStart: '2026-01-01' }).error, /שדה לא מוכר/)
  assert.match(validateLimitPatch({}).error, /שום שינוי/)
  assert.equal(validateLimitPatch(null).ok, false)
})

test('limitSnapshot: ערכי ברירת מחדל כשאין רשומה', () => {
  assert.deepEqual(limitSnapshot(null), { sessionLimitUsd: null, weeklyLimitUsd: null, blocked: false, note: '' })
  assert.deepEqual(limitSnapshot({ sessionLimitUsd: 0, weeklyLimitUsd: 5, blocked: true, note: 'x', sessionStart: new Date() }), { sessionLimitUsd: 0, weeklyLimitUsd: 5, blocked: true, note: 'x' })
})

test('parseAuditQuery: עמוד, גודל, פעולה מוכרת בלבד, שם כטקסט רגיל', () => {
  const q = parseAuditQuery(new URLSearchParams('page=3&pageSize=20&action=limits.update&user=a.b(c'), ['limits.update'])
  assert.equal(q.page, 3)
  assert.equal(q.pageSize, 20)
  assert.deepEqual(q.filter, { action: 'limits.update', userName: { $regex: 'a\\.b\\(c', $options: 'i' } })
  const d = parseAuditQuery(new URLSearchParams('page=-4&pageSize=5000&action=drop'), ['limits.update'])
  assert.deepEqual(d, { page: 1, pageSize: AUDIT_PAGE_SIZE, filter: {} })
  assert.equal(escapeRegex('[x]*'), '\\[x\\]\\*')
})
