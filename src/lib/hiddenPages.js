// הסתרה חלקית של ספר גלוי: טווחי עמודים (Book.hiddenPageRanges) שרק מנהלי הספרייה ובעל הספר רואים.
// לוגיקה טהורה, בטוחה לדפדפן ולשרת. טווח הוא { from, to } (כולל את שניהם, מספור מ-1).
// ספר שלם מוסתר נשאר Book.isHidden — לכן אי אפשר להסתיר כאן את כל העמודים. טסטים: hiddenPages.test.mjs.

export const MAX_HIDDEN_RANGES = 500
const MAX_PAGE = 999999

export const HIDDEN_PAGE_FORBIDDEN = 'העמוד הזה מוסתר ואינו זמין כרגע'
export const HIDE_ALL_ERROR = 'בחרתם את כל העמודים. כדי להסתיר את הספר כולו, השתמשו ב"הסתר".'

const validPage = (n) => Number.isSafeInteger(n) && n >= 1 && n <= MAX_PAGE

/** ממיין ומאחד טווחים חופפים או צמודים */
function mergeRanges(ranges) {
  const sorted = [...ranges].sort((a, b) => a.from - b.from || a.to - b.to)
  const out = []
  for (const { from, to } of sorted) {
    const last = out[out.length - 1]
    if (last && from <= last.to + 1) last.to = Math.max(last.to, to)
    else out.push({ from, to })
  }
  return out
}

/** כמה עמודים מוסתרים (מתוך total, כשהוא ידוע) */
export function hiddenPagesCount(ranges, total) {
  const max = Number.isSafeInteger(total) && total >= 0 ? total : Infinity
  return (ranges || []).reduce((sum, { from, to }) => sum + Math.max(0, Math.min(to, max) - from + 1), 0)
}

/**
 * טווחים שהגיעו כ-JSON (בשרת) → רשימה ממוינת ומאוחדת. null / [] = אין עמודים מוסתרים.
 * total — מספר העמודים בספר, כשהוא ידוע: טווח מעבר לו נדחה, וכך גם הסתרת כל העמודים.
 * @returns {{ ok: true, ranges: { from: number, to: number }[] } | { ok: false, error: string }}
 */
export function normalizeHiddenRanges(value, { total } = {}) {
  if (value === undefined || value === null) return { ok: true, ranges: [] }
  if (!Array.isArray(value) || value.length > MAX_HIDDEN_RANGES) return { ok: false, error: 'רשימת העמודים להסתרה לא תקינה.' }
  for (const range of value) {
    if (!range || !validPage(range.from) || !validPage(range.to) || range.from > range.to) {
      return { ok: false, error: 'רשימת העמודים להסתרה לא תקינה.' }
    }
  }
  const ranges = mergeRanges(value.map(({ from, to }) => ({ from, to })))
  if (Number.isSafeInteger(total) && total >= 0 && ranges.length) {
    if (ranges[ranges.length - 1].to > total) return { ok: false, error: `יש בספר רק ${total} עמודים.` }
    if (hiddenPagesCount(ranges, total) >= total) return { ok: false, error: HIDE_ALL_ERROR }
  }
  return { ok: true, ranges }
}

/**
 * קלט טופס ("1-5, 8, 20-30") → טווחים. מפרידים: פסיק, נקודה-פסיק או רווח; מקף רגיל או ארוך.
 * מחרוזת ריקה = אין עמודים מוסתרים.
 * @returns {{ ok: true, ranges: { from: number, to: number }[] } | { ok: false, error: string }}
 */
export function parseHiddenPagesInput(input, { total } = {}) {
  const text = String(input ?? '').replace(/\s*[-–—־]\s*/g, '-').trim()
  if (!text) return { ok: true, ranges: [] }
  const ranges = []
  for (const part of text.split(/[\s,;]+/).filter(Boolean)) {
    const ends = part.split('-')
    if (ends.length > 2 || !ends.every((end) => /^\d+$/.test(end))) return { ok: false, error: `לא הבנו את "${part}". כתבו מספרי עמודים וטווחים, למשל 1-5, 8, 20-30.` }
    const from = Number(ends[0])
    const to = Number(ends[ends.length - 1])
    if (!validPage(from) || !validPage(to)) return { ok: false, error: `"${part}" אינו מספר עמוד.` }
    if (from > to) return { ok: false, error: `בטווח "${part}" עמוד הסוף לפני עמוד ההתחלה.` }
    ranges.push({ from, to })
    if (ranges.length > MAX_HIDDEN_RANGES) return { ok: false, error: 'רשימת העמודים להסתרה לא תקינה.' }
  }
  return normalizeHiddenRanges(ranges, { total })
}

/** "1–5, 8, 20–30" */
export function formatHiddenRanges(ranges) {
  return (ranges || []).map(({ from, to }) => (from === to ? String(from) : `${from}-${to}`)).join(', ')
}

export function isPageHidden(ranges, pageNumber) {
  return Boolean(ranges?.some(({ from, to }) => pageNumber >= from && pageNumber <= to))
}

/** מי רואה עמודים מוסתרים: מנהלי הספרייה ובעל הספר */
export function canSeeHiddenPages(book, { isAdmin = false, userId } = {}) {
  const ownerId = book?.ownerId?._id ?? book?.ownerId
  return isAdmin || Boolean(userId && ownerId && String(ownerId) === String(userId))
}

/** האם העמוד הזה חסום בפני הצופה */
export function isPageHiddenFrom(book, pageNumber, viewer) {
  return isPageHidden(book?.hiddenPageRanges, pageNumber) && !canSeeHiddenPages(book, viewer)
}

/** תנאי MongoDB שמתאימים לעמודים שבטווחים: [{ pageNumber: { $gte, $lte } }] */
export function hiddenPageConditions(ranges) {
  return (ranges || []).map(({ from, to }) => ({ pageNumber: { $gte: from, $lte: to } }))
}

/** מספר העמוד הגלוי הראשון — לתמונה הממוזערת בקטלוג */
export function firstVisiblePage(ranges) {
  const first = ranges?.[0]
  return first && first.from === 1 ? first.to + 1 : 1
}

/** מספרי עמודים בודדים → טווחים (מיזוג ספרים) */
export function rangesFromPageNumbers(numbers) {
  return mergeRanges((numbers || []).map((n) => ({ from: n, to: n })))
}
