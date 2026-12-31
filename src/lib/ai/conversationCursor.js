/**
 * סמן הדפדוף ברשימת השיחות — לוגיקה טהורה (conversationCursor.test.mjs).
 * המיון: lastMessageAt יורד ואז _id יורד, כך שהסדר יציב גם כששתי שיחות עודכנו באותה מילישנייה.
 * הסמן הוא base64url של { t: <ms>, id: <ObjectId> } של השיחה האחרונה בעמוד.
 */

const OBJECT_ID = /^[a-f0-9]{24}$/i

/**
 * @param {{ lastMessageAt: Date|string|number, _id: any }} last  השיחה האחרונה בעמוד
 * @returns {string}
 */
export function encodeListCursor(last) {
  const t = new Date(last.lastMessageAt).getTime()
  return Buffer.from(JSON.stringify({ t, id: String(last._id) }), 'utf8').toString('base64url')
}

/**
 * @param {string|null|undefined} raw
 * @returns {{ ok: true, value: { t: Date, id: string } | null } | { ok: false }}
 *   value null — אין סמן (העמוד הראשון)
 */
export function decodeListCursor(raw) {
  if (raw === null || raw === undefined || raw === '') return { ok: true, value: null }
  if (typeof raw !== 'string' || raw.length > 200 || !/^[A-Za-z0-9_-]+$/.test(raw)) return { ok: false }
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'))
    if (!parsed || typeof parsed.t !== 'number' || !Number.isFinite(parsed.t) || typeof parsed.id !== 'string' || !OBJECT_ID.test(parsed.id)) return { ok: false }
    return { ok: true, value: { t: new Date(parsed.t), id: parsed.id } }
  } catch {
    return { ok: false }
  }
}

/**
 * התנאי ל"אחרי הסמן" במיון היורד. toId ממיר מחרוזת ל-ObjectId (מוזרק, כדי שהקובץ יישאר טהור).
 * @template T
 * @param {{ t: Date, id: string }} cursor
 * @param {(id: string) => T} toId
 */
export function afterCursorFilter(cursor, toId) {
  return { $or: [{ lastMessageAt: { $lt: cursor.t } }, { lastMessageAt: cursor.t, _id: { $lt: toId(cursor.id) } }] }
}
