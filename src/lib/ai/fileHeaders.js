/**
 * שמות קבצים וכותרות הורדה בצ'אט ה-AI — לוגיקה טהורה (fileHeaders.test.mjs).
 */
import { ATTACHMENT_LIMITS } from './attachments.js'

const MAX_FILENAME = 200
// תווי בקרה ותווי כיווניות בלתי נראים (מאפשרים להסוות סיומת: "doc\u202Efdp.exe")
const UNSAFE_CHARS = /[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g

/**
 * שם קובץ שהועלה: בלי נתיב, בלי תווי בקרה/כיווניות, עד 200 תווים (הסיומת נשמרת).
 * @param {unknown} raw
 */
export function cleanUploadFilename(raw) {
  const base = String(raw ?? '').split(/[\\/]/).pop() || ''
  const name = base.replace(UNSAFE_CHARS, '').replace(/\s+/g, ' ').trim()
  if (!name || name === '.' || name === '..') return 'file'
  if (name.length <= MAX_FILENAME) return name
  const dot = name.lastIndexOf('.')
  const ext = dot > 0 && name.length - dot <= 12 ? name.slice(dot) : ''
  return name.slice(0, MAX_FILENAME - ext.length) + ext
}

/** RFC 5987: קידוד UTF-8 לפרמטר filename* */
function rfc5987(value) {
  return encodeURIComponent(value).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
}

/**
 * כותרת Content-Disposition בטוחה: filename ב-ASCII (גיבוי לדפדפנים ישנים) + filename* ב-UTF-8.
 * @param {string} filename
 * @param {{ inline?: boolean }} [opts]
 */
export function contentDisposition(filename, { inline = false } = {}) {
  const name = cleanUploadFilename(filename)
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${rfc5987(name)}`
}

/** הגודל המרבי של קובץ מכל סוג (לבדיקה מוקדמת לפני קריאת הקובץ) */
export const MAX_UPLOAD_BYTES = Math.max(...Object.values(ATTACHMENT_LIMITS.maxBytes))

/**
 * קוד הסטטוס לסירוב של classifyAttachment: קובץ גדול מדי — 413, כל השאר — 400.
 * @param {{ ok: false, error: string }} classification
 */
export function uploadErrorStatus(classification) {
  return /גדול מדי/.test(classification.error) ? 413 : 400
}
