/**
 * לוגיקה טהורה של תיבת הכתיבה בצ'אט ה-AI: מתי Enter שולח, זיהוי סוג קובץ מצורף, בדיקת קובץ לפני
 * העלאה ותצוגת גודל. בלי DOM — טסטים ב-composerKeys.test.js.
 */
import { ACCEPT_ATTR, ATTACHMENT_LIMITS } from '@/lib/ai/attachments'

/** קוד המקש שדפדפנים מדווחים בזמן הרכבת תווים (IME) */
const IME_KEYCODE = 229

/**
 * האם הקשה על מקש שולחת את ההודעה.
 * Enter רגיל שולח; Shift+Enter — שורה חדשה; בזמן הרכבת תווים (IME) — אף פעם לא שולח.
 * במסך מגע (coarsePointer) Enter מוסיף שורה (אין שם Shift נוח), ורק Ctrl/Cmd+Enter שולח.
 * @param {{ key: string, shiftKey?: boolean, ctrlKey?: boolean, metaKey?: boolean, altKey?: boolean,
 *   isComposing?: boolean, keyCode?: number }} event
 * @param {{ coarsePointer?: boolean }} [options]
 */
export function shouldSubmitOnKeyDown(event, { coarsePointer = false } = {}) {
  if (!event || event.key !== 'Enter') return false
  if (event.isComposing || event.keyCode === IME_KEYCODE) return false
  if (event.shiftKey || event.altKey) return false
  const withModifier = Boolean(event.ctrlKey || event.metaKey)
  if (coarsePointer) return withModifier
  return true
}

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp'])
const IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

// סיומות הטקסט נגזרות מ-ACCEPT_ATTR, כדי שהרשימה כאן לא תיסחף מזו של השרת
const TEXT_EXTENSIONS = new Set(
  ACCEPT_ATTR.split(',')
    .map((e) => e.trim().replace(/^\./, '').toLowerCase())
    .filter((e) => e && e !== 'pdf' && e !== 'docx' && !IMAGE_EXTENSIONS.has(e))
)

function extensionOf(name) {
  const m = /\.([A-Za-z0-9]+)$/.exec(String(name || ''))
  return m ? m[1].toLowerCase() : ''
}

/**
 * סוג הקובץ המצורף לפי הסיומת (כמו ACCEPT_ATTR), ואם אין סיומת מתאימה — לפי סוג ה-MIME ל-PDF ולתמונות
 * (השרת מזהה אותם לפי התוכן; DOCX וטקסט — רק לפי הסיומת). null — לא נתמך.
 * @param {{ name?: string, type?: string }} file
 * @returns {'pdf'|'docx'|'image'|'text'|null}
 */
export function guessAttachmentKind(file) {
  const ext = extensionOf(file?.name)
  if (ext === 'pdf') return 'pdf'
  if (ext === 'docx') return 'docx'
  if (IMAGE_EXTENSIONS.has(ext)) return 'image'
  if (TEXT_EXTENSIONS.has(ext)) return 'text'
  const type = String(file?.type || '').toLowerCase()
  if (type === 'application/pdf') return 'pdf'
  if (IMAGE_MIME.has(type)) return 'image'
  if (type === DOCX_MIME && !ext) return 'docx'
  return null
}

export const UNSUPPORTED_TYPE_ERROR = 'סוג הקובץ אינו נתמך. אפשר לצרף PDF, DOCX, קובץ טקסט או תמונה (PNG, JPG, GIF, WEBP).'

/**
 * בדיקת קובץ לפני העלאה. מחזיר הודעת שגיאה בעברית, או null כשהקובץ תקין.
 * @param {{ name?: string, type?: string, size?: number }} file
 * @param {{ existingCount?: number }} [options] — כמה קבצים (תקינים) כבר מצורפים להודעה
 */
export function validateAttachmentFile(file, { existingCount = 0 } = {}) {
  if (existingCount >= ATTACHMENT_LIMITS.perMessage) return `אפשר לצרף עד ${ATTACHMENT_LIMITS.perMessage} קבצים להודעה אחת`
  const kind = guessAttachmentKind(file)
  if (!kind) return UNSUPPORTED_TYPE_ERROR
  const size = Number(file?.size) || 0
  if (size <= 0) return 'הקובץ ריק'
  const max = ATTACHMENT_LIMITS.maxBytes[kind]
  if (size > max) return `הקובץ גדול מדי (עד ${formatBytes(max)} לקובץ מסוג זה)`
  return null
}

const KB = 1024
const MB = 1024 * 1024

/**
 * גודל קובץ לתצוגה: "512 B", "340 KB", "1.2 MB", "10 MB" (בסיס 1024). המספרים והיחידות בלטינית — מוצג
 * בתוך טקסט עברי בלי בעיית כיוון, כי זה ערך אחד.
 * @param {number} n
 */
export function formatBytes(n) {
  const bytes = Math.max(0, Number(n) || 0)
  if (bytes < KB) return `${Math.round(bytes)} B`
  if (bytes < MB) return `${Math.max(1, Math.round(bytes / KB))} KB`
  const mb = bytes / MB
  const rounded = mb >= 100 ? Math.round(mb) : Math.round(mb * 10) / 10
  return `${rounded} MB`
}
