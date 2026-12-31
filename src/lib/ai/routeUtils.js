/**
 * עזרים משותפים לראוטים תחת src/app/api/ai/**: קריאת גוף JSON, המרת מזהה ושגיאת שרת כללית.
 */
import mongoose from 'mongoose'
import { aiError } from './access.js'

/** @param {string} id */
export const toObjectId = (id) => new mongoose.Types.ObjectId(id)

/**
 * המשתמש המחובר עם שם תצוגה תמיד (משתמש בלי שם בפרופיל — "משתמש"), לשמירה על שיחות והודעות.
 * @template {{ id: string, name?: string|null }} U
 * @param {U} user
 * @returns {U & { name: string }}
 */
export function actor(user) {
  return { ...user, name: String(user.name || '').trim() || 'משתמש' }
}

/**
 * גוף JSON של בקשה. optional — גוף ריק מתקבל כ-undefined (למשל POST בלי גוף).
 * @param {Request} request
 * @param {{ optional?: boolean }} [opts]
 * @returns {Promise<{ ok: true, value: any } | { ok: false, response: Response }>}
 */
export async function readJsonBody(request, { optional = false } = {}) {
  let raw
  try {
    raw = await request.text()
  } catch {
    return { ok: false, response: aiError(400, 'לא ניתן לקרוא את גוף הבקשה') }
  }
  if (!raw.trim()) return optional ? { ok: true, value: undefined } : { ok: false, response: aiError(400, 'גוף הבקשה חסר') }
  try {
    return { ok: true, value: JSON.parse(raw) }
  } catch {
    return { ok: false, response: aiError(400, 'גוף הבקשה אינו JSON תקין') }
  }
}

/**
 * שגיאה לא צפויה: נרשמת ללוג השרת, ולמשתמש — הודעה כללית בעברית (בלי פרטים פנימיים).
 * @param {string} where
 * @param {unknown} err
 */
export function serverError(where, err) {
  console.error(`[ai] ${where}:`, /** @type {any} */ (err)?.message || err)
  return aiError(500, 'אירעה שגיאה בשרת. אפשר לנסות שוב.')
}
