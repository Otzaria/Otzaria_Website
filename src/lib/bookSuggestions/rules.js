// הצעת ספר חדש (הטופס ב-/library/books) — השדות, הבדיקות והכרעות המנהלים. טהור: בלי DB, רשת או DOM, imports
// יחסיים (נבדק ב-node:test). משמש גם את הטופס בדפדפן וגם את השרת, כך ששניהם דורשים בדיוק אותו דבר.
// בדיקה שהקישור באמת קיים — linkCheck.js (רשת, רק בשרת).

export const LIMITS = Object.freeze({
  bookName: 200,
  authorEra: 200,
  link: 2000,
  reply: 2000,
  pagesCommitment: 10000,
  textStreams: 20,
})

/** המציע לוקח על עצמו לפחות כמה עמודים — פחות מזה אי אפשר לשלוח */
export const MIN_PAGES = 5
const MIN_PAGES_TEXT = `כדי להציע ספר יש לקחת על עצמך לפחות ${MIN_PAGES} עמודים`

export const CLARITY_OPTIONS = Object.freeze([
  { value: 'clear', label: 'כן, הכתב ברור' },
  { value: 'partial', label: 'ברור ברובו, יש מקומות קשים לקריאה' },
  { value: 'unclear', label: 'לא, הכתב קשה לקריאה' },
])

export const SCRIPT_OPTIONS = Object.freeze([
  { value: 'square', label: 'כתב מרובע' },
  { value: 'rashi', label: 'כתב רש"י' },
  { value: 'mixed', label: 'גם מרובע וגם רש"י' },
  { value: 'other', label: 'כתב אחר (למשל כתב יד)' },
])

/** השדות לפי סדרם בטופס — גם סדר המעבר לשדה השגוי הראשון */
export const FIELD_ORDER = Object.freeze([
  'bookName', 'authorEra', 'link', 'confirmedNew', 'pagesCommitment', 'clarity', 'scriptType', 'textStreams',
])

export const MAX_ADMIN_PAGE = 100_000
export const STATUSES = Object.freeze(['pending', 'approved', 'rejected'])
export const STATUS_LABELS = Object.freeze({ pending: 'ממתינה לתשובה', approved: 'אושרה', rejected: 'לא אושרה' })
export const STATUS_TONES = Object.freeze({ pending: 'warning', approved: 'success', rejected: 'error' })
export const ACTIONS = Object.freeze(['approve', 'reject', 'reply', 'reopen'])

const labelOf = (options, value) => options.find((o) => o.value === value)?.label || ''
export const clarityLabel = (value) => labelOf(CLARITY_OPTIONS, value)
export const scriptLabel = (value) => labelOf(SCRIPT_OPTIONS, value)

const singleLine = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')

/** מספר שלם מתוך שדה טקסט ("12") או מספר; אחרת NaN */
function wholeNumber(v) {
  if (typeof v === 'number') return Number.isSafeInteger(v) ? v : NaN
  return typeof v === 'string' && /^\d{1,9}$/.test(v.trim()) ? Number(v.trim()) : NaN
}

/** דף הבית של אתר (גם "/he" וכדומה) — קישור שמוביל לאתר ולא לספר */
const isHomePage = (url) => /^\/(?:he|en|ar|iw)?\/?$/i.test(url.pathname) && !url.search && url.hash.length <= 1

/**
 * הקישור לסריקה: כתובת מלאה של http / https, לספר עצמו ולא לדף הבית. קישור בלי https:// בתחילתו — מושלם.
 * @returns {{ ok: true, value: string } | { ok: false, error: string }}
 */
export function normalizeLink(raw) {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) return { ok: false, error: 'יש להדביק קישור לסריקה של הספר' }
  const invalid = { ok: false, error: 'הקישור אינו תקין. יש להעתיק את הכתובת המלאה משורת הכתובת של הדפדפן' }
  if (text.length > LIMITS.link || /\s/.test(text)) return invalid
  let url
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`)
  } catch {
    return invalid
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password || url.port) return invalid
  if (!url.hostname.includes('.')) return invalid
  if (url.href.length > LIMITS.link) return invalid
  if (isHomePage(url)) return { ok: false, error: 'זה קישור לדף הבית של האתר. יש להיכנס לספר עצמו ולהעתיק משם את הקישור' }
  return { ok: true, value: url.href }
}

/**
 * בדיקת הטופס — כל השדות חובה, חוץ מ-notifyByEmail (בקשה לקבל את התשובה גם במייל; ברירת המחדל — לא).
 * @param {Record<string, unknown>} raw
 * @returns {{ ok: true, value: { bookName: string, authorEra: string, link: string, confirmedNew: true, pagesCommitment: number,
 *   clarity: string, scriptType: string, textStreams: number, notifyByEmail: boolean } } | { ok: false, errors: Record<string, string> }}
 */
export function validateSuggestion(raw) {
  const errors = {}
  const text = (field, missing) => {
    const value = singleLine(raw?.[field])
    if (!value) errors[field] = missing
    else if (value.length > LIMITS[field]) errors[field] = `אפשר לכתוב עד ${LIMITS[field]} תווים`
    return value
  }
  const number = (field, min, missing, tooLow) => {
    const value = wholeNumber(raw?.[field])
    if (Number.isNaN(value)) errors[field] = missing
    else if (value < min && tooLow) errors[field] = tooLow
    else if (value < min || value > LIMITS[field]) errors[field] = `יש לכתוב מספר בין ${min} ל-${LIMITS[field]}`
    return value
  }
  const choice = (field, options, missing) => {
    const value = raw?.[field]
    if (!options.some((o) => o.value === value)) errors[field] = missing
    return value
  }

  const bookName = text('bookName', 'יש לכתוב את שם הספר')
  const authorEra = text('authorEra', 'יש לכתוב את דור המחבר')
  const link = normalizeLink(raw?.link)
  if (!link.ok) errors.link = link.error
  if (raw?.confirmedNew !== true) errors.confirmedNew = 'יש לבדוק שהספר אינו קיים בתוכנה, ולסמן שבדקת'
  const pagesCommitment = number('pagesCommitment', MIN_PAGES, `יש לכתוב מספר עמודים (לפחות ${MIN_PAGES})`, MIN_PAGES_TEXT)
  const clarity = choice('clarity', CLARITY_OPTIONS, 'יש לבחור אם הכתב ברור')
  const scriptType = choice('scriptType', SCRIPT_OPTIONS, 'יש לבחור את סוג הכתב')
  const textStreams = number('textStreams', 1, 'יש לכתוב כמה זרמי טקסט יש בדף')

  if (Object.keys(errors).length > 0) return { ok: false, errors }
  return {
    ok: true,
    value: { bookName, authorEra, link: link.value, confirmedNew: true, pagesCommitment, clarity, scriptType, textStreams, notifyByEmail: raw.notifyByEmail === true },
  }
}

/** השדה השגוי הראשון לפי סדר הטופס, או null */
export const firstErrorField = (errors) => FIELD_ORDER.find((field) => errors?.[field]) || null

/**
 * פעולת מנהל: אישור / דחייה (תגובה — לא חובה), תגובה בלבד (חובה טקסט), או החזרה לממתינות.
 * @returns {{ ok: true, value: { action: string, reply: string } } | { ok: false, error: string }}
 */
export function normalizeDecision(raw) {
  const action = raw?.action
  if (!ACTIONS.includes(action)) return { ok: false, error: 'הפעולה אינה מוכרת' }
  const reply = typeof raw.reply === 'string' ? raw.reply.trim() : ''
  if (reply.length > LIMITS.reply) return { ok: false, error: `התגובה ארוכה מדי (עד ${LIMITS.reply} תווים)` }
  if (action === 'reply' && !reply) return { ok: false, error: 'יש לכתוב תגובה' }
  return { ok: true, value: { action, reply } }
}

/** המצב אחרי הפעולה */
export function statusAfter(action, status) {
  if (action === 'approve') return 'approved'
  if (action === 'reject') return 'rejected'
  if (action === 'reopen') return 'pending'
  return status
}

/** למה הפעולה לא אפשרית במצב הנוכחי (null — אפשרית) */
export function decisionConflict(action, status) {
  if (action === 'reopen') return status === 'pending' ? 'ההצעה כבר ממתינה לתשובה' : null
  if ((action === 'approve' || action === 'reject') && status !== 'pending') return 'כבר ניתנה החלטה על ההצעה הזו'
  return null
}
