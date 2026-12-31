/**
 * רשימת השיחות בסרגל: קיבוץ לפי תקופות (כמו ChatGPT) ובניית שאילתת החיפוש — לוגיקה טהורה
 * (conversationList.test.mjs). התאריכים לפי שעון ירושלים.
 */

export const PERIODS = [
  { id: 'today', label: 'היום' },
  { id: 'yesterday', label: 'אתמול' },
  { id: 'week', label: 'שבעת הימים האחרונים' },
  { id: 'month', label: 'שלושים הימים האחרונים' },
  { id: 'older', label: 'תקופות קודמות' },
]

const DAY_KEY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' })

/** מספר הימים הקלנדריים (שעון ירושלים) בין שני רגעים: 0 = אותו יום */
export function calendarDaysBetween(earlier, later) {
  const a = Date.parse(DAY_KEY.format(new Date(earlier)))
  const b = Date.parse(DAY_KEY.format(new Date(later)))
  return Math.round((b - a) / 86_400_000)
}

/** @returns {'today'|'yesterday'|'week'|'month'|'older'} */
export function periodOf(date, now) {
  const days = calendarDaysBetween(date, now)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 7) return 'week'
  if (days < 30) return 'month'
  return 'older'
}

/**
 * קבוצות לפי תקופה, בסדר הקבוע; קבוצה ריקה לא מוחזרת. הסדר בתוך קבוצה נשמר.
 * @template {{ lastMessageAt: string|Date }} T
 * @param {T[]} conversations
 * @param {Date|number} now
 * @returns {{ id: string, label: string, items: T[] }[]}
 */
export function groupByPeriod(conversations, now) {
  const buckets = new Map(PERIODS.map((p) => [p.id, []]))
  for (const c of conversations || []) buckets.get(periodOf(c.lastMessageAt, now)).push(c)
  return PERIODS.filter((p) => buckets.get(p.id).length).map((p) => ({ ...p, items: buckets.get(p.id) }))
}

/** ביטוי רגולרי בטוח לחיפוש תת-מחרוזת (בלי תווים מיוחדים, עד 100 תווים) */
export function searchRegexSource(q) {
  const s = String(q || '').trim().slice(0, 100)
  if (!s) return null
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** כמה שיחות לכל היותר נאספות מחיפוש בתוכן ההודעות, בכל עמוד של הרשימה */
export const CONTENT_MATCH_LIMIT = 500

/**
 * ה-aggregate (על AiMessage) של החיפוש בתוכן ההודעות: מזהי השיחות שיש בהן הודעה תואמת — לפי סדר הרשימה
 * עצמה (lastMessageAt יורד ואז _id יורד) ורק אחרי סמן הדפדוף, כך שהמגבלה שומרת את השיחות שיוצגו ראשונות
 * ולא קבוצה שרירותית, וגם בעמודים הבאים לא מתפספסות שיחות.
 * @param {{ rx: any, conversationsCollection: string, afterCursor: Record<string, any>|null, limit: number }} p
 *   afterCursor — התנאי של afterCursorFilter (conversationCursor.js), או null בעמוד הראשון
 */
export function contentMatchPipeline({ rx, conversationsCollection, afterCursor, limit }) {
  return [
    { $match: { kind: { $in: ['user', 'assistant'] }, text: rx } },
    { $group: { _id: '$conversationId' } },
    { $lookup: { from: conversationsCollection, localField: '_id', foreignField: '_id', as: 'conversation' } },
    { $unwind: '$conversation' },
    { $project: { lastMessageAt: '$conversation.lastMessageAt' } },
    ...(afterCursor ? [{ $match: afterCursor }] : []),
    { $sort: { lastMessageAt: -1, _id: -1 } },
    { $limit: limit },
  ]
}

/** קטע מתוך טקסט סביב המופע הראשון של החיפוש (לתצוגת תוצאה) */
export function snippetAround(text, q, radius = 60) {
  const s = String(text || '')
  const needle = String(q || '').trim()
  if (!s || !needle) return ''
  const i = s.toLowerCase().indexOf(needle.toLowerCase())
  if (i < 0) return ''
  const start = Math.max(0, i - radius)
  const end = Math.min(s.length, i + needle.length + radius)
  return `${start > 0 ? '…' : ''}${s.slice(start, end).replace(/\s+/g, ' ').trim()}${end < s.length ? '…' : ''}`
}
