/**
 * מצב המכסות כפי שנשלח לדפדפן — לוגיקה טהורה (clientQuota.test.mjs).
 * למשתמש רגיל — אחוזים וזמני איפוס בלבד; למנהל כללי נוספים usedUsd / limitUsd בכל חלון.
 */
import { formatResetsIn, quotaBlockMessage } from './quota.js'

/**
 * @param {ReturnType<typeof import('./quota.js').quotaStatus>} status
 * @param {{ isAdmin?: boolean, now?: Date|number }} [opts]
 */
export function clientQuota(status, { isAdmin = false, now = new Date() } = {}) {
  const bar = (b) => ({
    percent: b.percent,
    resetsAt: b.resetsAt,
    resetText: b.resetsAt ? formatResetsIn(b.resetsAt, now) : null,
    ...(isAdmin ? { usedUsd: b.usedUsd, limitUsd: b.limitUsd } : {}),
  })
  return {
    session: bar(status.session),
    week: bar(status.week),
    blocked: status.blocked,
    exceeded: status.exceeded,
    message: status.exceeded ? quotaBlockMessage(status, now) : null,
  }
}
