/**
 * GET/PUT /api/developers/hub/prefs — העדפות אישיות של מרכז העבודה בחשבון (מועדפים, קבוצות מאגרים, תצוגות שמורות, מסננים, עמודות,
 * מיון, צפיפות, מסך ראשי). בלי תלות ב-Next: התלויות מוזרקות, כדי שאפשר יהיה לבדוק (כפיל זיכרון ו-MongoDB אמיתי).
 *
 * עקרונות:
 *  - הרשומה נקבעת לפי session.user.id בלבד; שום שדה בגוף הבקשה לא בוחר משתמש או מפתח.
 *  - ההעדפות לעולם לא מעניקות הרשאה: זה רק JSON מנורמל (parsePrefs) של הגדרות תצוגה. מאגר פרטי ששמור בהן מסונן מחדש מול מה שהצופה
 *    רשאי לראות בכל טעינה (resolveScope מקבל רק מתארים שהשרת סינן), ולכן גם אחרי שהרשאה נשללה הוא לא נחשף.
 *  - גרסה אופטימית: rev = גרסת הרשומה (0 = אין רשומה). PUT עם rev שאינו הנוכחי → 409 עם המצב הנוכחי, והלקוח ממזג ומנסה שוב.
 *  - שערים: מתג האזור (404), session (401), CSRF ל-PUT (403), הגבלת קצב ל-PUT (429), קלט (400). כשל אחסון → 503 בלי פרטים.
 *
 * שער הדגל: DEVELOPER_HUB_ENABLED, כמו כל האזור. אין דגל נפרד: הנתון הוא הגדרות תצוגה של הצופה עצמו.
 */
import { checkSameOrigin } from '../../corrections/http.js'
import { isDevhubEnabled } from '../flags.js'
import { defaultPrefs, parsePrefs } from './views.js'

export const PREFS_NS = 'hub-prefs'
const HEADERS = { 'cache-control': 'private, no-store' }
const USER_ID = /^[A-Za-z0-9_-]{1,64}$/
const out = (status, body, extra = {}) => ({ status, body, headers: { ...HEADERS, ...extra } })

const view = (record) => (record ? { prefs: parsePrefs(record.value?.prefs), rev: record.version } : { prefs: defaultPrefs(), rev: 0 })

/**
 * @param {{ request: Request, body: any }} input  body — גוף ה-PUT כבר מפוענח (או null)
 * @param {{ env?: Record<string, string|undefined>, getSession: () => Promise<any>,
 *   store: { get: Function, insertIfAbsent: Function, replaceIfVersion: Function },
 *   rateLimit?: (userId: string) => Promise<{ ok: boolean, retryAfter?: number }> }} deps
 * @returns {Promise<{ status: number, body: object, headers: Record<string, string> }>}
 */
export async function handleHubPrefs({ request, body }, { env = process.env, getSession, store, rateLimit }) {
  if (!isDevhubEnabled(env)) return out(404, { ok: false, error: 'not_found', message: 'לא נמצא' })
  const write = request.method === 'PUT'
  if (write && !checkSameOrigin(request, env).ok) return out(403, { ok: false, error: 'csrf_rejected', message: 'הבקשה לא נשלחה מתוך האתר.' })
  const session = await getSession()
  const userId = session?.user?.id == null ? '' : String(session.user.id)
  if (!USER_ID.test(userId)) return out(401, { ok: false, error: 'unauthorized', message: 'נדרשת התחברות.' })
  const key = `u-${userId}`
  try {
    if (!write) return out(200, { ok: true, ...view(await store.get(PREFS_NS, key)) })
    if (rateLimit) {
      const rl = await rateLimit(userId)
      if (!rl.ok) return out(429, { ok: false, error: 'rate_limited', message: 'יותר מדי בקשות. נסו שוב בעוד רגע.' }, { 'retry-after': String(rl.retryAfter ?? 60) })
    }
    const validBody = body && typeof body === 'object' && !Array.isArray(body)
    if (!validBody || !body.prefs || typeof body.prefs !== 'object' || Array.isArray(body.prefs) || !Number.isInteger(body.rev) || body.rev < 0) {
      return out(400, { ok: false, error: 'invalid_input', message: 'נדרשים prefs (אובייקט) ו-rev (מספר שלם).' })
    }
    const value = { prefs: parsePrefs(body.prefs) }
    const result = body.rev === 0
      ? await store.insertIfAbsent(PREFS_NS, key, value).then((r) => ({ ok: r.inserted, record: r.record }))
      : await store.replaceIfVersion(PREFS_NS, key, body.rev, value)
    if (!result.ok) return out(409, { ok: false, error: 'conflict', message: 'ההעדפות עודכנו ממקום אחר.', ...view(result.record) })
    return out(200, { ok: true, ...view(result.record) })
  } catch (error) {
    console.error('[devhub-hub] prefs failed:', error?.name || 'error')
    return out(503, { ok: false, error: 'unavailable', message: 'שמירת ההעדפות אינה זמינה כרגע.' })
  }
}
