/**
 * בדיקת גופי הבקשות של ראוטי צ'אט ה-AI — לוגיקה טהורה (requestBodies.test.mjs).
 * כל פונקציה מחזירה { ok: true, value } או { ok: false, error } — הודעת שגיאה בעברית למשתמש.
 * בלי ייבוא '@/...' (נבדק ב-node:test).
 */

export const MAX_TEXT_CHARS = 100_000
export const MAX_TITLE_CHARS = 120
export const MAX_QUERY_CHARS = 200
export const MAX_ATTACHMENTS = 5

const OBJECT_ID = /^[a-f0-9]{24}$/i
// UUID מהדפדפן (crypto.randomUUID) או כל מזהה קצר דומה
const CLIENT_REQUEST_ID = /^[A-Za-z0-9_-]{1,100}$/
// מזהי tool_use של ה-API ("toolu_...")
const TOOL_USE_ID = /^[A-Za-z0-9_-]{1,200}$/
const MODEL_ID = /^[a-z0-9.-]{1,100}$/

const ok = (value) => ({ ok: true, value })
const fail = (error) => ({ ok: false, error })

/** @param {unknown} v */
export function isObjectIdString(v) {
  return typeof v === 'string' && OBJECT_ID.test(v)
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

/**
 * גוף שליחת הודעה: { text, attachments?, model?, clientRequestId, retry? }.
 * retry: true — בלי טקסט ובלי קבצים (מריץ שוב את הסוכן על ההיסטוריה הקיימת).
 * @param {unknown} body
 * @returns {{ ok: true, value: { text: string, attachments: string[], model: string|null, clientRequestId: string, retry: boolean } } | { ok: false, error: string }}
 */
export function parseSendBody(body) {
  if (!isPlainObject(body)) return fail('גוף הבקשה אינו תקין')
  const b = /** @type {Record<string, any>} */ (body)
  if (typeof b.clientRequestId !== 'string' || !CLIENT_REQUEST_ID.test(b.clientRequestId)) return fail('חסר מזהה בקשה תקין')
  if (b.retry !== undefined && typeof b.retry !== 'boolean') return fail('השדה retry אינו תקין')
  let model = null
  if (b.model !== undefined && b.model !== null && b.model !== '') {
    if (typeof b.model !== 'string' || !MODEL_ID.test(b.model)) return fail('מזהה המודל אינו תקין')
    model = b.model
  }
  if (b.text !== undefined && b.text !== null && typeof b.text !== 'string') return fail('טקסט ההודעה אינו תקין')
  const text = typeof b.text === 'string' ? b.text : ''
  if (b.attachments !== undefined && b.attachments !== null && !Array.isArray(b.attachments)) return fail('רשימת הקבצים אינה תקינה')
  const rawAttachments = Array.isArray(b.attachments) ? b.attachments : []

  if (b.retry === true) {
    if (text.trim() || rawAttachments.length) return fail('ניסיון חוזר נשלח בלי טקסט ובלי קבצים')
    return ok({ text: '', attachments: [], model, clientRequestId: b.clientRequestId, retry: true })
  }

  if (text.length > MAX_TEXT_CHARS) return fail('ההודעה ארוכה מדי (עד 100,000 תווים)')
  if (!rawAttachments.every(isObjectIdString)) return fail('מזהה קובץ מצורף אינו תקין')
  const attachments = [...new Set(rawAttachments.map((id) => id.toLowerCase()))]
  if (attachments.length > MAX_ATTACHMENTS) return fail(`אפשר לצרף עד ${MAX_ATTACHMENTS} קבצים להודעה`)
  if (!text.trim() && !attachments.length) return fail('אי אפשר לשלוח הודעה ריקה')
  return ok({ text, attachments, model, clientRequestId: b.clientRequestId, retry: false })
}

/**
 * גוף הכרעה באישור פעולה: { messageId, toolUseId, decision: 'approve'|'reject' }.
 * @param {unknown} body
 * @returns {{ ok: true, value: { messageId: string, toolUseId: string, decision: 'approve'|'reject' } } | { ok: false, error: string }}
 */
export function parseDecisionBody(body) {
  if (!isPlainObject(body)) return fail('גוף הבקשה אינו תקין')
  const b = /** @type {Record<string, any>} */ (body)
  if (!isObjectIdString(b.messageId)) return fail('מזהה ההודעה אינו תקין')
  if (typeof b.toolUseId !== 'string' || !TOOL_USE_ID.test(b.toolUseId)) return fail('מזהה הפעולה אינו תקין')
  if (b.decision !== 'approve' && b.decision !== 'reject') return fail('ההכרעה חייבת להיות אישור או דחייה')
  return ok({ messageId: b.messageId, toolUseId: b.toolUseId, decision: b.decision })
}

/**
 * כותרת שיחה: 1–120 תווים אחרי trim (רווחים ושורות מתכווצים לרווח אחד).
 * @param {unknown} raw
 * @returns {{ ok: true, value: string } | { ok: false, error: string }}
 */
export function parseTitle(raw) {
  if (typeof raw !== 'string') return fail('כותרת השיחה חסרה')
  const title = raw.replace(/\s+/g, ' ').trim()
  if (!title) return fail('כותרת השיחה ריקה')
  if (title.length > MAX_TITLE_CHARS) return fail(`כותרת השיחה ארוכה מדי (עד ${MAX_TITLE_CHARS} תווים)`)
  return ok(title)
}

/**
 * גוף יצירת שיחה: {} או { title }.
 * @param {unknown} body
 * @returns {{ ok: true, value: { title: string|null } } | { ok: false, error: string }}
 */
export function parseCreateBody(body) {
  if (body === undefined || body === null) return ok({ title: null })
  if (!isPlainObject(body)) return fail('גוף הבקשה אינו תקין')
  const b = /** @type {Record<string, any>} */ (body)
  if (b.title === undefined || b.title === null || b.title === '') return ok({ title: null })
  const t = parseTitle(b.title)
  return t.ok ? ok({ title: t.value }) : t
}

/**
 * גוף הסתעפות: { messageId, inclusive?: boolean = true }.
 * @param {unknown} body
 * @returns {{ ok: true, value: { messageId: string, inclusive: boolean } } | { ok: false, error: string }}
 */
export function parseForkBody(body) {
  if (!isPlainObject(body)) return fail('גוף הבקשה אינו תקין')
  const b = /** @type {Record<string, any>} */ (body)
  if (!isObjectIdString(b.messageId)) return fail('מזהה ההודעה אינו תקין')
  if (b.inclusive !== undefined && typeof b.inclusive !== 'boolean') return fail('השדה inclusive אינו תקין')
  return ok({ messageId: b.messageId, inclusive: b.inclusive !== false })
}

/**
 * מחרוזת החיפוש ברשימה: trim, עד 200 תווים. ריקה → null.
 * @param {string|null|undefined} raw
 */
export function normalizeQuery(raw) {
  const q = String(raw ?? '').trim().slice(0, MAX_QUERY_CHARS).trim()
  return q || null
}
