import test from 'node:test'
import assert from 'node:assert/strict'
import { clientQuota } from './clientQuota.js'

const now = new Date('2026-12-22T10:00:00Z')
const status = {
  session: { limitUsd: 2, usedUsd: 2.5, percent: 100, resetsAt: '2026-12-22T12:15:00.000Z' },
  week: { limitUsd: 10, usedUsd: 3, percent: 30, resetsAt: null },
  blocked: false,
  exceeded: 'session',
}

test('משתמש רגיל: אחוזים וזמן איפוס בלבד, בלי דולרים', () => {
  const q = clientQuota(status, { isAdmin: false, now })
  assert.deepEqual(q.session, { percent: 100, resetsAt: '2026-12-22T12:15:00.000Z', resetText: 'בעוד שעתיים ו-15 דקות' })
  assert.deepEqual(q.week, { percent: 30, resetsAt: null, resetText: null })
  assert.equal(q.exceeded, 'session')
  assert.match(q.message, /חמש השעות/)
  assert.equal(JSON.stringify(q).includes('Usd'), false)
})

test('מנהל כללי: גם usedUsd / limitUsd', () => {
  const q = clientQuota({ ...status, exceeded: null }, { isAdmin: true, now })
  assert.equal(q.session.usedUsd, 2.5)
  assert.equal(q.week.limitUsd, 10)
  assert.equal(q.message, null)
})
