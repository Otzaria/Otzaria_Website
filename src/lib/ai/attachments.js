/**
 * קבצים מצורפים לצ'אט ה-AI — זיהוי סוג לפי תוכן הקובץ (לא לפי מה שהדפדפן הצהיר), מגבלות, חילוץ טקסט
 * מ-DOCX ובניית בלוק ה-API. לוגיקה טהורה (attachments.test.mjs).
 *
 * PDF ותמונות נשלחים למודל כמו שהם (base64). DOCX — הטקסט שחולץ, כמסמך טקסט. TXT — כמסמך טקסט.
 * כל הקבצים של שיחה נשלחים מחדש בכל בקשה, ולכן יש גם תקרה לשיחה כולה (מגבלת הבקשה של ה-API: 32MB).
 */
import { unzipSync, strFromU8 } from 'fflate'

const MB = 1024 * 1024

export const ATTACHMENT_LIMITS = {
  perMessage: 5,
  // גודל קובץ מרבי לפי סוג
  maxBytes: { pdf: 10 * MB, image: 5 * MB, docx: 10 * MB, text: 2 * MB },
  // סך הבתים שנשלחים למודל בשיחה אחת (PDF ותמונות לפי גודל, טקסט לפי אורך הטקסט)
  maxConversationBytes: 18 * MB,
  // טקסט שחולץ — עד מיליון תווים לקובץ
  maxTextChars: 1_000_000,
}

const TEXT_EXTENSIONS = new Set(['txt', 'md', 'csv', 'tsv', 'json', 'xml', 'html', 'htm', 'yml', 'yaml', 'log', 'js', 'jsx', 'ts', 'tsx', 'mjs', 'py', 'dart', 'rs', 'cs', 'java', 'kt', 'go', 'css', 'sql', 'sh', 'ps1', 'toml', 'ini'])
const IMAGE_TYPES = { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }

export const ACCEPT_ATTR = '.pdf,.docx,.png,.jpg,.jpeg,.gif,.webp,' + [...TEXT_EXTENSIONS].map((e) => `.${e}`).join(',')

function ext(filename) {
  const m = /\.([A-Za-z0-9]+)$/.exec(String(filename || ''))
  return m ? m[1].toLowerCase() : ''
}

function startsWith(buf, bytes, offset = 0) {
  if (buf.length < offset + bytes.length) return false
  for (let i = 0; i < bytes.length; i++) if (buf[offset + i] !== bytes[i]) return false
  return true
}

/** סוג תמונה לפי חתימת הבתים, או null */
export function imageTypeOf(buf) {
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return IMAGE_TYPES.png
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return IMAGE_TYPES.jpeg
  if (startsWith(buf, [0x47, 0x49, 0x46, 0x38])) return IMAGE_TYPES.gif
  if (startsWith(buf, [0x52, 0x49, 0x46, 0x46]) && startsWith(buf, [0x57, 0x45, 0x42, 0x50], 8)) return IMAGE_TYPES.webp
  return null
}

/** האם הבתים הם טקסט UTF-8 תקין (בלי NUL) */
export function isUtf8Text(buf) {
  if (buf.includes(0)) return false
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buf)
    return true
  } catch {
    return false
  }
}

/**
 * זיהוי ובדיקת קובץ.
 * @param {{ filename: string, buffer: Uint8Array }} file
 * @returns {{ ok: true, kind: 'pdf'|'docx'|'text'|'image', contentType: string } | { ok: false, error: string }}
 */
export function classifyAttachment({ filename, buffer }) {
  const buf = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer || [])
  if (!buf.length) return { ok: false, error: 'הקובץ ריק' }
  const e = ext(filename)
  let result
  if (startsWith(buf, [0x25, 0x50, 0x44, 0x46, 0x2d])) result = { kind: 'pdf', contentType: 'application/pdf' }
  else if (imageTypeOf(buf)) result = { kind: 'image', contentType: imageTypeOf(buf) }
  else if (startsWith(buf, [0x50, 0x4b, 0x03, 0x04]) && e === 'docx') result = { kind: 'docx', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }
  else if (TEXT_EXTENSIONS.has(e) && isUtf8Text(buf)) result = { kind: 'text', contentType: 'text/plain; charset=utf-8' }
  else return { ok: false, error: 'סוג הקובץ אינו נתמך. אפשר לצרף PDF, DOCX, קובץ טקסט או תמונה (PNG, JPG, GIF, WEBP).' }
  const max = ATTACHMENT_LIMITS.maxBytes[result.kind]
  if (buf.length > max) return { ok: false, error: `הקובץ גדול מדי (עד ${Math.round(max / MB)}MB לקובץ מסוג זה)` }
  return { ok: true, ...result }
}

function decodeXmlEntities(s) {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => safeCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, '&')
}

function safeCodePoint(n) {
  try {
    return String.fromCodePoint(n)
  } catch {
    return ''
  }
}

/**
 * הטקסט של מסמך DOCX: פסקאות בשורות נפרדות, טאבים ושבירות שורה. בלי עיצוב.
 * הגנה מפצצת zip: רק word/document.xml, ועד 50MB אחרי פריסה.
 * @param {Uint8Array} buffer
 * @returns {string}
 */
export function extractDocxText(buffer) {
  let files
  try {
    files = unzipSync(buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer), {
      filter: (f) => f.name === 'word/document.xml' && f.originalSize <= 50 * MB,
    })
  } catch {
    throw new Error('קובץ ה-DOCX פגום')
  }
  const xmlBytes = files['word/document.xml']
  if (!xmlBytes) throw new Error('קובץ ה-DOCX אינו מסמך Word תקין')
  const xml = strFromU8(xmlBytes)
  // מעבר אחד לפי סדר המסמך: רצי טקסט (<w:t>), טאב, שבירת שורה וסוף פסקה. כל השאר (עיצוב) — מתעלמים.
  // <w:t> בלבד — לא <w:tbl>/<w:tc> (אחרי "w:t" חייב רווח או ">")
  const token = /<w:t(?=[\s>])[^>]*>([^<]*)<\/w:t>|<w:tab\b[^>]*\/>|<w:(?:br|cr)\b[^>]*\/>|<\/w:p>/g
  let out = ''
  for (const m of xml.matchAll(token)) {
    if (m[1] !== undefined) out += decodeXmlEntities(m[1])
    else out += m[0].startsWith('<w:tab') ? '\t' : '\n'
  }
  return out.replace(/\n{3,}/g, '\n\n').trim()
}

/**
 * כמה בתים הקובץ "שוקל" בבקשה למודל: PDF ותמונה — הגודל; טקסט/DOCX — אורך הטקסט.
 * @param {{ kind: string, size: number, extractedText?: string|null }} att
 */
export function requestWeight(att) {
  if (att.kind === 'pdf' || att.kind === 'image') return att.size || 0
  return Buffer.byteLength(att.extractedText || '', 'utf8')
}

/**
 * בלוק ה-API לקובץ.
 * @param {{ kind: string, filename: string, contentType: string, extractedText?: string|null }} att
 * @param {Buffer|null} buffer  הבתים (ל-PDF ולתמונה)
 */
export function attachmentBlock(att, buffer) {
  if (att.kind === 'image') {
    return { type: 'image', source: { type: 'base64', media_type: att.contentType, data: Buffer.from(buffer).toString('base64') } }
  }
  if (att.kind === 'pdf') {
    return { type: 'document', title: att.filename, source: { type: 'base64', media_type: 'application/pdf', data: Buffer.from(buffer).toString('base64') } }
  }
  return { type: 'document', title: att.filename, source: { type: 'text', media_type: 'text/plain', data: att.extractedText || '' } }
}
