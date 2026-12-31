/**
 * זמנים בצ'אט — לוגיקה טהורה (timeFormat.test.js). שעון ירושלים, כמו בשאר האתר (lib/adminTerms).
 */
import { ageText, calendarDay } from '@/lib/adminTerms'

const TIME_FORMAT = new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit', hour12: false })

function toMs(date) {
  if (date === null || date === undefined || date === '') return NaN
  return new Date(date).getTime()
}

/** בסרגל השיחות: היום — שעה ("14:05"); אחרת — "אתמול" / "לפני 3 ימים" / תאריך */
export function listTimeText(date, now = Date.now()) {
  const ms = toMs(date)
  if (!Number.isFinite(ms)) return ''
  if (calendarDay(now) - calendarDay(ms) <= 0) return TIME_FORMAT.format(ms)
  return ageText(ms, now)
}

/** ליד הודעה: "14:05" היום, "אתמול, 09:30", ואחרת — יום יחסי / תאריך */
export function messageTimeText(date, now = Date.now()) {
  const ms = toMs(date)
  if (!Number.isFinite(ms)) return ''
  const days = calendarDay(now) - calendarDay(ms)
  if (days <= 0) return TIME_FORMAT.format(ms)
  if (days === 1) return `אתמול, ${TIME_FORMAT.format(ms)}`
  return ageText(ms, now)
}
