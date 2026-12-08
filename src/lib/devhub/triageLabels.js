/**
 * התוויות של תור הדיווחים באזור המפתחים — טהור, בלי מודל ה-DB (משמש גם ברכיב הלקוח TriageQueue).
 */
export const TRIAGE_BUCKETS = Object.freeze({
  'publish-error': { label: 'פתיחת ה-issue נכשלה', tone: 'error' },
  held: { label: 'עוכב בבדיקה האוטומטית', tone: 'warning' },
  'awaiting-reply': { label: 'ממתין לתשובת המדווח', tone: 'info' },
  'auto-triage': { label: 'בבדיקה אוטומטית', tone: 'neutral' },
  'pending-publish': { label: 'ממתין לפתיחת issue', tone: 'neutral' },
})

export const REPORT_TYPES = Object.freeze({ bug: 'תקלה', crash: 'קריסה', performance: 'ביצועים', suggestion: 'הצעה' })
