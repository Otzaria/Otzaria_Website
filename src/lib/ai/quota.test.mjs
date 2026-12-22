import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SESSION_MS, WEEK_MS, currentWindow, openWindows, effectiveLimits, quotaStatus, quotaBlockMessage,
  formatResetsIn, monthStart, budgetExceeded,
} from './quota.js'

const T0 = new Date('2026-12-22T10:00:00Z')
const plus = (ms) => new Date(T0.getTime() + ms)

test('currentWindow: פתוח עד רגע לפני הסוף; בלי התחלה או אחרי הסוף — null', () => {
  assert.deepEqual(currentWindow(T0, plus(SESSION_MS - 1), SESSION_MS), { start: T0, resetsAt: plus(SESSION_MS) })
  assert.equal(currentWindow(T0, plus(SESSION_MS), SESSION_MS), null)
  assert.equal(currentWindow(null, T0, SESSION_MS), null)
  assert.equal(currentWindow('not a date', T0, SESSION_MS), null)
})

test('openWindows: חלון פתוח נשמר, חלון שנגמר נפתח עכשיו', () => {
  const now = plus(6 * 60 * 60 * 1000)
  const r = openWindows({ sessionStart: T0, weekStart: T0 }, now)
  assert.equal(r.sessionStart.getTime(), now.getTime())
  assert.equal(r.weekStart.getTime(), T0.getTime())
  assert.equal(r.changed, true)
  const same = openWindows({ sessionStart: T0, weekStart: T0 }, plus(1000))
  assert.equal(same.changed, false)
  assert.equal(openWindows({}, T0).changed, true)
})

test('effectiveLimits: אישי גובר, null → ברירת מחדל, 0 אישי נשמר (חסימה מעשית)', () => {
  const settings = { defaultSessionLimitUsd: 2, defaultWeeklyLimitUsd: 10 }
  assert.deepEqual(effectiveLimits(null, settings), { sessionLimitUsd: 2, weeklyLimitUsd: 10, blocked: false })
  assert.deepEqual(effectiveLimits({ sessionLimitUsd: 5, weeklyLimitUsd: null, blocked: true }, settings), { sessionLimitUsd: 5, weeklyLimitUsd: 10, blocked: true })
  assert.equal(effectiveLimits({ sessionLimitUsd: 0 }, settings).sessionLimitUsd, 0)
})

test('quotaStatus: אחוזים, זמן איפוס, וחריגה — שבועית קודמת לחמש שעות', () => {
  const limits = { sessionLimitUsd: 2, weeklyLimitUsd: 10, blocked: false }
  const s = quotaStatus({ limits, sessionStart: T0, weekStart: T0, sessionUsedUsd: 1, weekUsedUsd: 3, now: plus(1000) })
  assert.equal(s.session.percent, 50)
  assert.equal(s.week.percent, 30)
  assert.equal(s.session.resetsAt, plus(SESSION_MS).toISOString())
  assert.equal(s.week.resetsAt, plus(WEEK_MS).toISOString())
  assert.equal(s.exceeded, null)

  const over = quotaStatus({ limits, sessionStart: T0, weekStart: T0, sessionUsedUsd: 2.5, weekUsedUsd: 10, now: plus(1000) })
  assert.equal(over.session.percent, 100)
  assert.equal(over.exceeded, 'week')

  // חלון שנגמר — הניצול מתאפס ל-0 גם אם נשאר סכום ישן
  const expired = quotaStatus({ limits, sessionStart: T0, weekStart: T0, sessionUsedUsd: 5, weekUsedUsd: 5, now: plus(SESSION_MS + 1) })
  assert.equal(expired.session.percent, 0)
  assert.equal(expired.session.resetsAt, null)
  assert.equal(expired.exceeded, null)
})

test('quotaStatus: מכסה 0 — 100% וחסום; blocked גובר על הכל', () => {
  const zero = quotaStatus({ limits: { sessionLimitUsd: 0, weeklyLimitUsd: 10, blocked: false }, sessionUsedUsd: 0, weekUsedUsd: 0, now: T0 })
  assert.equal(zero.session.percent, 100)
  assert.equal(zero.exceeded, 'session')
  const blocked = quotaStatus({ limits: { sessionLimitUsd: 2, weeklyLimitUsd: 10, blocked: true }, sessionUsedUsd: 0, weekUsedUsd: 0, now: T0 })
  assert.equal(blocked.exceeded, 'blocked')
})

test('quotaBlockMessage: איזו מכסה ומתי', () => {
  const limits = { sessionLimitUsd: 2, weeklyLimitUsd: 10, blocked: false }
  const s = quotaStatus({ limits, sessionStart: T0, weekStart: T0, sessionUsedUsd: 2, weekUsedUsd: 3, now: plus(3 * 60 * 60 * 1000) })
  assert.match(quotaBlockMessage(s, plus(3 * 60 * 60 * 1000)), /חמש השעות.*בעוד שעתיים/)
  assert.equal(quotaBlockMessage({ exceeded: null }, T0), null)
  assert.match(quotaBlockMessage({ exceeded: 'blocked' }, T0), /הושבת/)
})

test('formatResetsIn: דקות, שעות, ויום ושעה מעבר ל-24 שעות', () => {
  assert.equal(formatResetsIn(plus(60_000), T0), 'בעוד דקה')
  assert.equal(formatResetsIn(plus(45 * 60_000), T0), 'בעוד 45 דקות')
  assert.equal(formatResetsIn(plus(60 * 60_000), T0), 'בעוד שעה')
  assert.equal(formatResetsIn(plus(3 * 60 * 60_000 + 20 * 60_000), T0), 'בעוד 3 שעות ו-20 דקות')
  assert.match(formatResetsIn(plus(3 * 24 * 60 * 60_000), T0), /^ב.+, \d\d:\d\d$/)
  assert.equal(formatResetsIn(T0, plus(1)), 'עכשיו')
})

test('monthStart + budgetExceeded', () => {
  assert.equal(monthStart(T0).toISOString(), '2026-12-01T00:00:00.000Z')
  assert.equal(budgetExceeded(100, 100), true)
  assert.equal(budgetExceeded(100, 99.9), false)
  assert.equal(budgetExceeded(0, 1e9), false)
})
