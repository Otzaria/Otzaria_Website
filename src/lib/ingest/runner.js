/**
 * ההרצה התקופתית של השירות (נקראת מקרון חיצוני דרך route). כל משימה אידמפוטנטית: כפילות הרצה (שני טריגרים חופפים) לא כותבת פעמיים,
 * כי התור, התיבה והמסירות נתבעים באחסון במתן lease.
 *
 * tick (כל דקה): processInbox ואז drain. incremental (כל 15 דקות), hourly (כל שעה), nightly (פעם ביום): reconcile.
 */
export const TASKS = Object.freeze(['tick', 'inbox', 'drain', 'incremental', 'hourly', 'nightly'])

/** תקציב drain בטיק אחד: מתחת ל-maxDuration של ה-route, כדי שטיק לא יחפוף לבא. השאר נשאר בתור. */
export const DRAIN_BUDGET_MS = 50_000
export const DRAIN_MAX_OPS = 25

export async function runIngestTask(service, task, { now = Date.now, budgetMs = DRAIN_BUDGET_MS, maxOps = DRAIN_MAX_OPS } = {}) {
  if (!TASKS.includes(task)) throw new RangeError(`unknown ingest task: ${String(task).slice(0, 40)}`)
  if (task === 'inbox') return { inbox: await service.processInbox({ max: 200 }) }
  if (task === 'drain') return { drain: await service.drain({ maxOps, deadlineAt: now() + budgetMs }) }
  if (task === 'tick') {
    const inbox = await service.processInbox({ max: 200 })
    return { inbox, drain: await service.drain({ maxOps, deadlineAt: now() + budgetMs }) }
  }
  return { reconcile: await service.reconcile({ mode: task }) }
}
