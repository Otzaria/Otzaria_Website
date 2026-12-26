/**
 * תקציב כתיבות ומפסק מעגל, כשהמצב שלהם נשמר באחסון (לא בזיכרון תהליך): אתחול מחדש לא מאפס את המכסה.
 * מגבלות GitHub שנמדדו: 80 כתיבות לדקה, 500 לשעה, שנייה לפחות בין מוטציות. ברירת המחדל כאן: 60 / 400 / 1.1 שנ' (config.js,
 * ותקרות קשיחות שהתצורה לא יכולה לעבור).
 */
const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE

/** @returns {{ok:boolean, waitMs:number, reason:string|null}} */
export async function checkWriteBudget(store, cfg, now) {
  const [perMinute, perHour, last] = await Promise.all([store.countWrites(now - MINUTE), store.countWrites(now - HOUR), store.lastWriteAt()])
  if (perHour >= cfg.limits.writesPerHour) return { ok: false, waitMs: MINUTE, reason: 'hour_limit' }
  if (perMinute >= cfg.limits.writesPerMinute) return { ok: false, waitMs: 5000, reason: 'minute_limit' }
  const spacing = last + cfg.limits.spacingMs - now
  if (spacing > 0) return { ok: false, waitMs: spacing, reason: 'spacing' }
  return { ok: true, waitMs: 0, reason: null }
}

export async function breakerStatus(store, now) {
  const b = (await store.getState('breaker')) ?? { failures: 0, openUntil: 0 }
  return { ...b, open: b.openUntil > now }
}
export async function breakerSuccess(store) {
  const b = (await store.getState('breaker')) ?? {}
  if (b.failures || b.openUntil) await store.putState('breaker', { failures: 0, openUntil: 0 })
}
/** אחרי N כשלונות רצופים, או 429 / secondary limit: עוצרים לפרק הזמן שבתצורה (או Retry-After אם ארוך יותר). */
export async function breakerFailure(store, cfg, now, { rateLimited = false, retryAfterMs = 0 } = {}) {
  const b = (await store.getState('breaker')) ?? { failures: 0, openUntil: 0 }
  const failures = (b.failures ?? 0) + 1
  const trip = rateLimited || failures >= cfg.breaker.failures
  const openUntil = trip ? now + Math.max(cfg.breaker.pauseMs, retryAfterMs) : b.openUntil ?? 0
  await store.putState('breaker', { failures: trip ? 0 : failures, openUntil, reason: trip ? (rateLimited ? 'rate_limit' : 'consecutive_failures') : null })
  return { tripped: trip, openUntil }
}

/** סיווג שגיאת כתיבה: skip (תצורה: שדה/אפשרות חסרים) / permanent / rate_limit / transient. */
export function classifyError(e) {
  const code = String(e?.code ?? '')
  const status = Number(e?.status ?? 0)
  const msg = String(e?.message ?? '')
  if (code === 'field_missing' || code === 'option_missing') return { kind: 'skip' }
  if (code === 'RATE_LIMITED' || status === 429 || /secondary rate limit|rate limit exceeded/i.test(msg) || (status === 403 && e?.rateLimited)) {
    return { kind: 'rate_limit', retryAfterMs: Math.max(0, Number(e?.retryAfterSec ?? 0)) * 1000 }
  }
  if (e?.name === 'ProjectConfigError' || ['FORBIDDEN', 'NOT_FOUND', 'UNPROCESSABLE', 'INSUFFICIENT_SCOPES'].includes(code) || [401, 403, 404, 410, 422].includes(status)) return { kind: 'permanent' }
  return { kind: 'transient' }
}

/** השהיה מעריכית עם jitter (rand ב-[0,1)). */
export const backoffMs = (failures, rand = Math.random) => Math.round(Math.min(30 * MINUTE, 5000 * 2 ** Math.max(0, failures - 1)) * (0.5 + rand() / 2))
