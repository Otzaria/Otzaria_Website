import test from 'node:test'
import assert from 'node:assert/strict'
import { formatUsd, formatTokens, auditSummary, parseMoneyInput, quotaLevel, barHeights, seriesLabel } from './adminFormat.js'

test('formatUsd: שתי ספרות; פחות מסנט; מדויק', () => {
  assert.equal(formatUsd(1234.5), '$1,234.50')
  assert.equal(formatUsd(0), '$0.00')
  assert.equal(formatUsd(0.004), '<$0.01')
  assert.equal(formatUsd(0.0042, { precise: true }), '$0.0042')
  assert.equal(formatUsd(undefined), '$0.00')
})

test('formatTokens: קיצורים', () => {
  assert.equal(formatTokens(950), '950')
  assert.equal(formatTokens(1500), '1.5K')
  assert.equal(formatTokens(1000), '1K')
  assert.equal(formatTokens(12_345), '12K')
  assert.equal(formatTokens(2_000_000), '2M')
  assert.equal(formatTokens(-3), '0')
})

test('auditSummary: מפתח — רק רמז; מאגרים; מכסה; כללי בלי תוכן ההוראות', () => {
  assert.equal(auditSummary({ action: 'settings.provider', details: { field: 'api', cleared: false, hint: '…1234' } }), 'מפתח API עודכן (…1234)')
  assert.equal(auditSummary({ action: 'settings.provider', details: { field: 'admin', cleared: true } }), 'מפתח Admin API נמחק')
  assert.equal(auditSummary({ action: 'settings.repos', details: { added: ['a'], removed: ['b', 'c'] } }), 'נוספו: a · הוסרו: b, c')
  assert.equal(
    auditSummary({ action: 'limits.update', details: { targetUserName: 'דוד', before: { sessionLimitUsd: null, weeklyLimitUsd: 10, blocked: false, note: '' }, after: { sessionLimitUsd: 3, weeklyLimitUsd: 10, blocked: true, note: 'x' } } }),
    'דוד — מכסת סשן: ברירת מחדל ← $3.00 · חסימה: כבוי ← פעיל · ההערה עודכנה',
  )
  assert.equal(
    auditSummary({ action: 'settings.general', details: { webTools: { from: true, to: false }, extraInstructions: { fromLength: 1, toLength: 5 } } }),
    'כלי רשת: פעיל ← כבוי · ההוראות הנוספות עודכנו',
  )
  assert.equal(auditSummary({ action: 'settings.models', details: { defaultModel: { from: 'a', to: 'b' }, changed: { c: {} } } }), 'ברירת מחדל: a ← b · עודכנו: c')
  assert.equal(auditSummary({ action: 'message.send', details: null }), '')
})

test('parseMoneyInput: ריק — null; מספר תקין; אחרת NaN', () => {
  assert.equal(parseMoneyInput('', 10), null)
  assert.equal(parseMoneyInput(' $2.5 ', 10), 2.5)
  assert.equal(parseMoneyInput('0', 10), 0)
  assert.ok(Number.isNaN(parseMoneyInput('-1', 10)))
  assert.ok(Number.isNaN(parseMoneyInput('abc', 10)))
  assert.ok(Number.isNaN(parseMoneyInput('11', 10)))
  assert.ok(Number.isNaN(parseMoneyInput('1e3', 10000)))
})

test('quotaLevel', () => {
  assert.equal(quotaLevel(10), 'ok')
  assert.equal(quotaLevel(80), 'warn')
  assert.equal(quotaLevel(100), 'full')
})

test('barHeights: יחסי למקסימום, ערך קטן לפחות 2%, אפס — 0', () => {
  assert.deepEqual(barHeights([0, 1, 100]), [0, 2, 100])
  assert.deepEqual(barHeights([0, 0]), [0, 0])
  assert.deepEqual(barHeights([5, 10]), [50, 100])
})

test('seriesLabel', () => {
  assert.equal(seriesLabel('2026-12-05'), '5.12')
  assert.equal(seriesLabel('2026-03'), '3.2026')
})
