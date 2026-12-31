/**
 * מסך ניהול ה-AI, לשונית "ספק API" — לוגיקה טהורה (adminProvider.test.mjs): בדיקת מפתח לפני שמירה,
 * והודעות בעברית לשגיאות של Anthropic API (בדיקת חיבור, עלות בפועל). בלי DB ובלי '@/'.
 *
 * הערך של מפתח לעולם לא נכנס להודעה, ליומן או לתשובה — רק השדה והרמז ("…1234").
 */
import { looksLikeAnthropicKey } from './secrets.js'

export const KEY_FIELDS = ['api', 'admin']
const MAX_KEY_LENGTH = 400

const ENV_NAME = { api: 'ANTHROPIC_API_KEY', admin: 'ANTHROPIC_ADMIN_API_KEY' }

/**
 * בדיקת בקשת שמירה/מחיקה של מפתח.
 * @param {unknown} body  { field: 'api'|'admin', value: string } — value ריק = מחיקה
 * @param {{ api: 'env'|'db'|null, admin: 'env'|'db'|null }} sources  מקור המפתח הנוכחי לכל שדה
 * @returns {{ ok: true, field: 'api'|'admin', value: string, clear: boolean } | { ok: false, status: number, error: string }}
 */
export function validateKeyRequest(body, sources) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, status: 400, error: 'גוף הבקשה אינו תקין' }
  const { field, value } = /** @type {any} */ (body)
  if (!KEY_FIELDS.includes(field)) return { ok: false, status: 400, error: 'סוג המפתח אינו תקין' }
  if (value !== undefined && value !== null && typeof value !== 'string') return { ok: false, status: 400, error: 'המפתח אינו תקין' }
  if (sources?.[field] === 'env') {
    return {
      ok: false,
      status: 409,
      error: `המפתח מוגדר בשרת במשתנה הסביבה ${ENV_NAME[field]}, ולכן אי אפשר לשנות או למחוק אותו כאן. כדי לנהל אותו מהמסך — יש להסיר את המשתנה מהגדרות השרת.`,
    }
  }
  const trimmed = String(value || '').trim()
  if (!trimmed) {
    if (!sources?.[field]) return { ok: false, status: 400, error: 'אין מפתח שמור למחוק' }
    return { ok: true, field, value: '', clear: true }
  }
  if (trimmed.length > MAX_KEY_LENGTH || /\s/.test(trimmed)) return { ok: false, status: 400, error: 'המפתח אינו תקין' }
  if (!looksLikeAnthropicKey(trimmed, { admin: field === 'admin' })) {
    return {
      ok: false,
      status: 400,
      error: field === 'admin'
        ? 'זה לא נראה כמו מפתח Admin API של Anthropic (מתחיל ב-sk-ant-admin). את המפתח יוצרים ב-Claude Console, בהגדרות הארגון.'
        : 'זה לא נראה כמו מפתח API של Anthropic (מתחיל ב-sk-ant-, ולא מפתח Admin). את המפתח יוצרים ב-Claude Console, תחת API keys.',
    }
  }
  return { ok: true, field, value: trimmed, clear: false }
}

/**
 * הודעה בעברית לשגיאה של Anthropic API.
 * @param {{ kind: 'timeout'|'connection'|'http'|'unknown', status?: number|null, modelId?: string, admin?: boolean }} e
 */
export function anthropicErrorMessage({ kind, status, modelId, admin = false }) {
  const keyName = admin ? 'מפתח ה-Admin API' : 'מפתח ה-API'
  if (kind === 'timeout') return 'השרת של Anthropic לא ענה בזמן. נסו שוב בעוד רגע.'
  if (kind === 'connection') return 'אין חיבור לשרת של Anthropic מהשרת של האתר (רשת או DNS). בדקו את החיבור לאינטרנט של השרת.'
  if (kind === 'http') {
    if (status === 401) return `${keyName} נדחה (לא תקין, בוטל או שייך לחשבון אחר). צרו מפתח חדש ב-Claude Console והזינו אותו כאן.`
    if (status === 403) {
      return admin
        ? 'למפתח ה-Admin API אין הרשאה לנתוני העלות של הארגון.'
        : `${keyName} תקין, אבל אין לו הרשאה לפעולה הזו (ייתכן שה-workspace שלו מוגבל).`
    }
    if (status === 404) {
      return modelId
        ? `המפתח תקין, אבל המודל ${modelId} לא נמצא או שאינו זמין לחשבון. בחרו מודל ברירת מחדל אחר בלשונית "מודלים".`
        : 'הנתונים המבוקשים לא נמצאו בחשבון.'
    }
    if (status === 400 && admin) return 'הבקשה לנתוני העלות נדחתה — ייתכן שהשירות אינו זמין לארגון הזה.'
    if (status === 402) return 'אין יתרה בחשבון ה-API. יש להוסיף קרדיט או אמצעי תשלום ב-Claude Console (Billing).'
    if (status === 429) return 'יותר מדי בקשות ל-Anthropic כרגע (מגבלת קצב). נסו שוב בעוד דקה.'
    if (typeof status === 'number' && status >= 500) return 'השרת של Anthropic החזיר שגיאה זמנית. נסו שוב בעוד כמה דקות.'
    return `Anthropic החזיר שגיאה (קוד ${status ?? 'לא ידוע'}).`
  }
  return 'הבדיקה נכשלה בשגיאה לא צפויה. פרטים נרשמו בלוג השרת.'
}

/** הודעת ההצלחה של בדיקת החיבור */
export function connectionOkMessage(modelLabel) {
  return `החיבור תקין: המפתח התקבל, והמודל ${modelLabel} זמין.`
}
