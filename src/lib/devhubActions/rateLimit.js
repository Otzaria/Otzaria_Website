/**
 * הגבלת קצב למשתמש על POST /api/developers/actions — חלון קבוע (דקה) שנספר ב-MongoDB, כך שהמכסה משותפת בין כל
 * תהליכי ה-pm2. אם ה-DB לא זמין, נופלים בבטחה למונה בתוך התהליך (src/lib/rate-limit.js): המכסה אז לכל תהליך בנפרד
 * (עד פי N ממספר התהליכים) — עדיין חוסם לולאה/סקריפט, ולא פותח את הפעולה לחלוטין.
 */
import { checkRateLimit } from '../rate-limit.js'

export const ACTIONS_RATE_LIMIT = 30 // בקשות למשתמש בדקה (כולל dry-run וקריאות שנדחו אחרי session)
const WINDOW_MS = 60_000

export function createMongoActionRateLimiter({ getCollection, limit = ACTIONS_RATE_LIMIT, windowMs = WINDOW_MS, now = Date.now }) {
  let ready
  return async function check(userId) {
    const user = String(userId)
    try {
      const c = await getCollection()
      ready ??= c.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }).catch((error) => { ready = null; throw error })
      await ready
      const t = now()
      const windowStart = Math.floor(t / windowMs) * windowMs
      const doc = await c.findOneAndUpdate(
        { _id: `${user}:${windowStart}` },
        { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(windowStart + windowMs * 2) } },
        { upsert: true, returnDocument: 'after' },
      )
      const count = (doc?.value ?? doc)?.count
      if (!Number.isInteger(count)) throw new Error('rate-limit counter unavailable')
      return count <= limit ? { ok: true } : { ok: false, retryAfter: Math.max(1, Math.ceil((windowStart + windowMs - t) / 1000)) }
    } catch {
      return checkRateLimit(user, 'devhub-actions', limit, 'minute') ? { ok: true } : { ok: false, retryAfter: 60 }
    }
  }
}
