/**
 * מסך ניהול ה-AI, לשוניות "משתמשים ומכסות" ו"יומן" — לוגיקה טהורה (adminUsers.test.mjs): בדיקת עדכון מכסה
 * אישית, תמונת מצב ליומן, ופרמטרים של רשימת היומן. בלי DB ובלי '@/'.
 */
import { parseUsd } from './adminSettings.js'

export const USER_LIMITS = { sessionUsd: 1000, weeklyUsd: 5000, note: 500 }
const LIMIT_FIELDS = new Set(['sessionLimitUsd', 'weeklyLimitUsd', 'blocked', 'note'])

/**
 * בדיקת PUT /api/admin/ai/users/[id] — עדכון חלקי: רק השדות שנשלחו. null במכסה = ברירת המחדל.
 * @param {unknown} body
 * @returns {{ ok: true, set: Record<string, any> } | { ok: false, status: number, error: string }}
 */
export function validateLimitPatch(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, status: 400, error: 'גוף הבקשה אינו תקין' }
  const unknown = Object.keys(body).find((k) => !LIMIT_FIELDS.has(k))
  if (unknown) return { ok: false, status: 400, error: `שדה לא מוכר: ${unknown}` }
  const b = /** @type {any} */ (body)
  const set = {}
  for (const [key, max, label] of [['sessionLimitUsd', USER_LIMITS.sessionUsd, 'מכסת הסשן'], ['weeklyLimitUsd', USER_LIMITS.weeklyUsd, 'המכסה השבועית']]) {
    if (b[key] === undefined) continue
    if (b[key] === null) {
      set[key] = null
      continue
    }
    const v = parseUsd(b[key], max)
    if (v === null) return { ok: false, status: 400, error: `${label} חייבת להיות מספר בין 0 ל-${max.toLocaleString('en-US')} דולר, או ריקה (ברירת מחדל)` }
    set[key] = v
  }
  if (b.blocked !== undefined) {
    if (typeof b.blocked !== 'boolean') return { ok: false, status: 400, error: 'ערך החסימה אינו תקין' }
    set.blocked = b.blocked
  }
  if (b.note !== undefined) {
    if (typeof b.note !== 'string') return { ok: false, status: 400, error: 'ההערה אינה תקינה' }
    const note = b.note.trim()
    if (note.length > USER_LIMITS.note) return { ok: false, status: 400, error: `ההערה ארוכה מדי (עד ${USER_LIMITS.note} תווים)` }
    set.note = note
  }
  if (!Object.keys(set).length) return { ok: false, status: 400, error: 'לא נשלח שום שינוי' }
  return { ok: true, set }
}

/** תמונת המצב של מכסה אישית — ליומן (before/after) */
export function limitSnapshot(doc) {
  return {
    sessionLimitUsd: typeof doc?.sessionLimitUsd === 'number' ? doc.sessionLimitUsd : null,
    weeklyLimitUsd: typeof doc?.weeklyLimitUsd === 'number' ? doc.weeklyLimitUsd : null,
    blocked: doc?.blocked === true,
    note: doc?.note || '',
  }
}

export const AUDIT_PAGE_SIZE = 50

/** בריחה מתווים מיוחדים של ביטוי רגולרי — לחיפוש שם משתמש כטקסט רגיל */
export function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * פרמטרי GET /api/admin/ai/audit.
 * @param {URLSearchParams} params
 * @param {string[]} actions  הפעולות המוכרות (AI_AUDIT_ACTIONS)
 * @returns {{ page: number, pageSize: number, filter: Record<string, any> }}
 */
export function parseAuditQuery(params, actions) {
  const page = Math.min(10000, Math.max(1, Number.parseInt(params.get('page') || '1', 10) || 1))
  const size = Number.parseInt(params.get('pageSize') || '', 10)
  const pageSize = Number.isFinite(size) && size >= 10 && size <= 100 ? size : AUDIT_PAGE_SIZE
  const filter = {}
  const action = params.get('action') || ''
  if (actions.includes(action)) filter.action = action
  const user = (params.get('user') || '').trim().slice(0, 60)
  if (user) filter.userName = { $regex: escapeRegex(user), $options: 'i' }
  return { page, pageSize, filter }
}
