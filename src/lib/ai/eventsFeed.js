/**
 * זרם הצופים (/events) — קריאה מה-DB כל שנייה. לוגיקה טהורה (eventsFeed.test.mjs).
 *
 * הסמן הוא (updatedAt, _id) של ההודעה האחרונה שנקראה — קפדני, כך שגם מאות הודעות עם אותו updatedAt
 * (העתקה בהסתעפות) נקראות בעמודים בלי להיתקע. בנוסף נקראות שוב ההודעות שעודכנו ב-3 השניות האחרונות
 * (לפי שעון השרת): updatedAt נקבע בתהליך לפני הכתיבה, וכתיבה "איטית" עלולה להופיע ב-DB אחרי כתיבה
 * מאוחרת ממנה. הודעה שכבר נשלחה באותו updatedAt לא נשלחת שוב.
 */

export const FEED_OVERLAP_MS = 3000
export const FEED_POLL_MS = 1000
export const FEED_LIFETIME_MS = 10 * 60 * 1000
export const FEED_PAGE = 300

const MIN_ID = '000000000000000000000000'

/**
 * @param {string|null} raw  פרמטר since (ISO)
 * @returns {{ ok: true, value: { t: number, id: string } } | { ok: false }}
 */
export function initialFeedCursor(raw) {
  if (raw === null || raw === undefined || raw === '') return { ok: true, value: { t: 0, id: MIN_ID } }
  const t = Date.parse(String(raw))
  if (!Number.isFinite(t)) return { ok: false }
  // כולל הודעות שעודכנו בדיוק ב-since (הדפדפן מאחד לפי id + updatedAt, כך שכפילות לא מזיקה)
  return { ok: true, value: { t, id: MIN_ID } }
}

/** השוואת סמנים: שלילי — a לפני b */
export function compareCursor(a, b) {
  if (a.t !== b.t) return a.t - b.t
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/**
 * התנאי לשאילתה: אחרי הסמן, או עודכן בחלון החפיפה האחרון. toId ממיר מחרוזת ל-ObjectId.
 * @template T
 * @param {{ t: number, id: string }} cursor
 * @param {number} nowMs
 * @param {(id: string) => T} toId
 */
export function feedFilter(cursor, nowMs, toId) {
  const t = new Date(cursor.t)
  return {
    $or: [{ updatedAt: { $gt: t } }, { updatedAt: t, _id: { $gt: toId(cursor.id) } }, { updatedAt: { $gte: new Date(nowMs - FEED_OVERLAP_MS) } }],
  }
}

/**
 * מה לשלוח מתוך תוצאת השאילתה (ממוינת לפי updatedAt, _id), והסמן החדש.
 * @template {{ _id: any, updatedAt: Date|string|number }} M
 * @param {M[]} docs
 * @param {Map<string, number>} sent  id → updatedAt (ms) שכבר נשלח; מתעדכן כאן
 * @param {{ t: number, id: string }} cursor
 * @returns {{ fresh: M[], cursor: { t: number, id: string } }}
 */
export function takeFresh(docs, sent, cursor) {
  let next = cursor
  const fresh = []
  for (const d of docs || []) {
    const id = String(d._id)
    const t = new Date(d.updatedAt).getTime()
    const c = { t, id }
    if (compareCursor(c, next) > 0) next = c
    if (sent.get(id) === t) continue
    sent.set(id, t)
    fresh.push(d)
  }
  return { fresh, cursor: next }
}

/**
 * מפתח לזיהוי שינוי בשיחה — בלי updatedAt (ה-heartbeat של ריצה מעדכן אותו כל שנייה בלי שינוי גלוי).
 * @param {Record<string, any>} serialized  פלט serializeConversation
 */
export function conversationKey(serialized) {
  const { updatedAt: _ignored, ...rest } = serialized
  return JSON.stringify(rest)
}
