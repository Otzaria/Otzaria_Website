/**
 * הגבלת מקביליות לקריאות GitHub (טהור, בלי תלות ברשת). GitHub ממליץ לא להציף בקשות מקבילות (מגבלה משנית), ולכן כל
 * קריאה שמתפזרת על הרבה פריטים (מאגרים, עמודים, בדיקות הרשאה) עוברת כאן.
 */

/** מריץ worker על כל הפריטים, לא יותר מ-limit במקביל. מחזיר {ok, value|error} לכל פריט, באותו סדר (לא זורק) */
export async function settleLimit(items, limit, worker) {
  const results = new Array(items.length)
  let next = 0
  async function lane() {
    while (next < items.length) {
      const i = next
      next += 1
      try { results[i] = { ok: true, value: await worker(items[i], i) } } catch (error) { results[i] = { ok: false, error } }
    }
  }
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, lane))
  return results
}

/** כמו Promise.all עם הגבלה: זורק את השגיאה הראשונה (לפי סדר הפריטים) */
export async function mapLimit(items, limit, worker) {
  const results = await settleLimit(items, limit, worker)
  const failed = results.find((r) => !r.ok)
  if (failed) throw failed.error
  return results.map((r) => r.value)
}

/** מגביל גלובלי: limit(fn) מריץ fn כשיש מקום, לפי סדר ההגעה */
export function createLimiter(limit) {
  let active = 0
  const queue = []
  const release = () => {
    active -= 1
    const next = queue.shift()
    if (next) next()
  }
  return function run(fn) {
    return new Promise((resolve, reject) => {
      const start = () => {
        active += 1
        Promise.resolve().then(fn).then(resolve, reject).finally(release)
      }
      if (active < limit) start()
      else queue.push(start)
    })
  }
}

export function chunk(items, size) {
  const out = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}
