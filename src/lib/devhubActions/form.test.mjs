/**
 * מסך הפעולות: בניית גוף הבקשה מהטופס, ערך נוכחי מתשובת conflict, וסיכום התוצאה. הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ACTION_FORMS, buildActionBody, expectedFromCurrent, resultSummary } from './form.js'
import { ACTION_IDS } from './definitions.js'

const opts = { dryRun: true, idempotencyKey: 'k-12345678' }

test('לכל פעולה בשרת יש טופס, ולהפך', () => {
  assert.deepEqual(Object.keys(ACTION_FORMS).sort(), [...ACTION_IDS].sort())
})

test('buildActionBody: ערך נוכחי ריק = null; רשימות מופרדות בפסיק; זוג בהמלצת סיווג', () => {
  assert.deepEqual(buildActionBody({ action: 'set-area', repo: ' otzaria ', number: '5', area: 'PDF', expectedValue: '' }, opts),
    { action: 'set-area', dryRun: true, idempotencyKey: 'k-12345678', repo: 'otzaria', number: 5, value: 'PDF', expected: null })
  const labels = buildActionBody({ action: 'set-labels', repo: 'otzaria', number: '5', add: 'a, b', remove: '', expectedValue: 'bug' }, opts)
  assert.deepEqual([labels.add, labels.remove, labels.expected], [['a', 'b'], [], ['bug']])
  const tri = buildActionBody({ action: 'triage-decision', repo: 'otzaria', number: '5', decision: 'accept', recommendedArea: 'PDF', expectedArea: 'OCR', expectedStatus: '' }, opts)
  assert.deepEqual(tri.expected, { area: 'OCR', status: null })
  assert.equal(buildActionBody({ action: 'link-report', reportId: 'r1', number: '9', expectedValue: '' }, opts).expected, null)
  assert.equal(buildActionBody({ action: 'nope' }, opts), null)
})

test('expectedFromCurrent ו-resultSummary', () => {
  assert.deepEqual(expectedFromCurrent('set-area', 'OCR'), { expectedValue: 'OCR' })
  assert.deepEqual(expectedFromCurrent('assign', ['a', 'b']), { expectedValue: 'a, b' })
  assert.deepEqual(expectedFromCurrent('triage-decision', { area: 'PDF', status: null }), { expectedArea: 'PDF', expectedStatus: '' })
  assert.equal(resultSummary(200, { result: 'dry-run' }).tone, 'info')
  assert.equal(resultSummary(409, { message: 'שונה' }).tone, 'warning')
  assert.equal(resultSummary(403, { message: 'אין הרשאה' }).title, 'אין הרשאה')
  assert.equal(resultSummary(200, { result: 'done', replay: true }).title, 'כבר בוצע (אותה בקשה)')
})
