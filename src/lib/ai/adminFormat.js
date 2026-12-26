/**
 * מסך ניהול ה-AI — עזרי תצוגה טהורים לדפדפן (adminFormat.test.mjs): דולרים, טוקנים, שמות בעברית,
 * שדות כסף בטופס, סיכום שורת יומן וסולם לתרשים. בלי DB ובלי '@/'.
 */

/** "$1.23"; ערך חיובי קטן מסנט — "<$0.01"; precise — עד 4 ספרות (לשורות של קריאה בודדת) */
export function formatUsd(value, { precise = false } = {}) {
  const v = Number(value) || 0
  if (v > 0 && v < 0.01 && !precise) return '<$0.01'
  const digits = precise ? 4 : 2
  return `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: digits })}`
}

/** טוקנים בקיצור: 950 / 12.3K / 1.2M */
export function formatTokens(value) {
  const v = Math.max(0, Number(value) || 0)
  if (v >= 1_000_000) return `${trimZero((v / 1_000_000).toFixed(1))}M`
  if (v >= 10_000) return `${Math.round(v / 1000)}K`
  if (v >= 1000) return `${trimZero((v / 1000).toFixed(1))}K`
  return String(Math.round(v))
}

const trimZero = (s) => s.replace(/\.0$/, '')

export const PERIOD_OPTIONS = [
  { value: '7d', label: '7 ימים' },
  { value: '30d', label: '30 יום' },
  { value: 'month', label: 'החודש' },
  { value: 'all', label: 'הכול' },
]

export const EFFORT_LABELS = { low: 'נמוך', medium: 'בינוני', high: 'גבוה', xhigh: 'גבוה מאוד', max: 'מרבי' }

export const AUDIT_ACTION_LABELS = {
  'conversation.create': 'שיחה חדשה',
  'message.send': 'הודעה נשלחה',
  'conversation.rename': 'שינוי שם שיחה',
  'conversation.fork': 'הסתעפות שיחה',
  'conversation.export': 'ייצוא שיחה',
  'github.approve': 'אישור פעולה בגיטהאב',
  'github.reject': 'דחיית פעולה בגיטהאב',
  'limits.update': 'עדכון מכסה',
  'settings.provider': 'מפתח API',
  'settings.models': 'הגדרות מודלים',
  'settings.general': 'הגדרות כלליות',
  'settings.repos': 'מאגרים פרטיים',
}

const FIELD_LABELS = {
  webTools: 'כלי רשת',
  githubTools: 'כלי GitHub',
  defaultSessionLimitUsd: 'מכסת סשן (ברירת מחדל)',
  defaultWeeklyLimitUsd: 'מכסה שבועית (ברירת מחדל)',
  monthlyBudgetUsd: 'תקרה חודשית',
  extraInstructions: 'הוראות נוספות',
  defaultModel: 'מודל ברירת מחדל',
  sessionLimitUsd: 'מכסת סשן',
  weeklyLimitUsd: 'מכסה שבועית',
  blocked: 'חסימה',
  note: 'הערה',
}

const showValue = (key, v) => {
  if (v === null || v === undefined) return key.endsWith('Usd') ? 'ברירת מחדל' : '—'
  if (typeof v === 'boolean') return v ? 'פעיל' : 'כבוי'
  if (typeof v === 'number' && key.endsWith('Usd')) return formatUsd(v)
  return String(v)
}

/**
 * תיאור קצר בעברית של שורת יומן (פרטי השינוי). לא מציג תוכן הוראות או הערות — רק שהשתנו.
 * @param {{ action: string, details: any }} entry
 */
export function auditSummary(entry) {
  const d = entry?.details
  if (!d || typeof d !== 'object') return ''
  if (entry.action === 'settings.provider') {
    const which = d.field === 'admin' ? 'מפתח Admin API' : 'מפתח API'
    return d.cleared ? `${which} נמחק` : `${which} עודכן${d.hint ? ` (${d.hint})` : ''}`
  }
  if (entry.action === 'settings.repos') {
    const parts = []
    if (d.added?.length) parts.push(`נוספו: ${d.added.join(', ')}`)
    if (d.removed?.length) parts.push(`הוסרו: ${d.removed.join(', ')}`)
    return parts.join(' · ')
  }
  if (entry.action === 'limits.update') {
    const changes = Object.keys(FIELD_LABELS)
      .filter((k) => d.before && d.after && k in d.after && d.before[k] !== d.after[k])
      .map((k) => (k === 'note' ? 'ההערה עודכנה' : `${FIELD_LABELS[k]}: ${showValue(k, d.before[k])} ← ${showValue(k, d.after[k])}`))
    return `${d.targetUserName || 'משתמש'}${changes.length ? ` — ${changes.join(' · ')}` : ''}`
  }
  if (entry.action === 'settings.models') {
    const parts = []
    if (d.defaultModel) parts.push(`ברירת מחדל: ${d.defaultModel.from} ← ${d.defaultModel.to}`)
    if (d.added?.length) parts.push(`נוספו: ${d.added.join(', ')}`)
    if (d.removed?.length) parts.push(`הוסרו: ${d.removed.join(', ')}`)
    const changed = Object.keys(d.changed || {})
    if (changed.length) parts.push(`עודכנו: ${changed.join(', ')}`)
    return parts.join(' · ')
  }
  if (entry.action === 'settings.general') {
    return Object.entries(d)
      .map(([k, c]) => (k === 'extraInstructions' ? 'ההוראות הנוספות עודכנו' : `${FIELD_LABELS[k] || k}: ${showValue(k, c?.from)} ← ${showValue(k, c?.to)}`))
      .join(' · ')
  }
  return ''
}

/**
 * ערך שדה כסף בטופס: '' — ריק (null, "ברירת מחדל"); מספר תקין 0..max — המספר; אחרת NaN (שגיאה).
 * @param {string} text @param {number} max
 */
export function parseMoneyInput(text, max) {
  const s = String(text ?? '').trim().replace(/^\$/, '')
  if (!s) return null
  // ספרות, ואולי נקודה עשרונית אחת (בלי ביטוי עם כמת מקונן — detect-unsafe-regex)
  const [whole, fraction, ...rest] = s.split('.')
  if (rest.length || !/^\d+$/.test(whole) || (fraction !== undefined && !/^\d+$/.test(fraction))) return Number.NaN
  const v = Number(s)
  return v <= max ? v : Number.NaN
}

/** מצב פס המכסה: רגיל / מתקרב (80%+) / מלא */
export function quotaLevel(percent) {
  if (percent >= 100) return 'full'
  if (percent >= 80) return 'warn'
  return 'ok'
}

/**
 * גובה יחסי (0..100) של כל עמודה בתרשים, לפי הערך הגבוה בסדרה. ערך חיובי — לפחות 2%, כדי שיום עם שימוש קטן ייראה.
 * @param {number[]} values
 */
export function barHeights(values) {
  const max = Math.max(0, ...values.map((v) => Number(v) || 0))
  if (max <= 0) return values.map(() => 0)
  return values.map((v) => {
    const n = Number(v) || 0
    if (n <= 0) return 0
    return Math.max(2, Math.round((n / max) * 100))
  })
}

/** תווית קצרה לתאריך בתרשים: "22.12" ליום, "12.2026" לחודש */
export function seriesLabel(key) {
  const parts = String(key).split('-')
  if (parts.length === 3) return `${Number(parts[2])}.${Number(parts[1])}`
  if (parts.length === 2) return `${Number(parts[1])}.${parts[0]}`
  return String(key)
}
