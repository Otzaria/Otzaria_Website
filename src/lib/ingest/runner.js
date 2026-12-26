/**
 * ההרצה התקופתית של השירות (נקראת מקרון חיצוני דרך route). כל משימה אידמפוטנטית: כפילות הרצה (שני טריגרים חופפים) לא כותבת פעמיים,
 * כי התור, התיבה והמסירות נתבעים באחסון במתן lease.
 *
 * tick (כל דקה): processInbox ואז drain. incremental (כל 15 דקות), hourly (כל שעה), nightly (פעם ביום): reconcile.
 */
export const TASKS = Object.freeze(['tick', 'inbox', 'drain', 'incremental', 'hourly', 'nightly'])

export async function runIngestTask(service, task) {
  if (!TASKS.includes(task)) throw new RangeError(`unknown ingest task: ${String(task).slice(0, 40)}`)
  if (task === 'inbox') return { inbox: await service.processInbox({ max: 200 }) }
  if (task === 'drain') return { drain: await service.drain() }
  if (task === 'tick') {
    const inbox = await service.processInbox({ max: 200 })
    return { inbox, drain: await service.drain() }
  }
  return { reconcile: await service.reconcile({ mode: task }) }
}
