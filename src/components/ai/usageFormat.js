// עזרי תצוגה טהורים לפאנל השימוש (מכסות הצ'אט)

/** אחוז תקין 0..100, מעוגל; ערך לא מספרי → 0 */
export function clampPercent(p) {
  const n = Number(p)
  if (!Number.isFinite(n)) return 0
  return Math.min(100, Math.max(0, Math.round(n)))
}

/** "מתאפס בעוד שעתיים" — או מחרוזת ריקה כשאין טקסט */
export function resetLabel(window) {
  const text = typeof window?.resetText === 'string' ? window.resetText.trim() : ''
  return text ? `מתאפס ${text}` : ''
}

/** גוון הפס: normal / high (80 ומעלה) / full (100 ומעלה) */
export function usageTone(percent) {
  const n = Number(percent)
  if (!Number.isFinite(n)) return 'normal'
  if (n >= 100) return 'full'
  if (n >= 80) return 'high'
  return 'normal'
}

/** "$1.25" — ערך חסר/לא מספרי → מחרוזת ריקה */
export function formatUsd(n) {
  if (n == null || n === '') return ''
  const v = Number(n)
  if (!Number.isFinite(v)) return ''
  return `$${v.toFixed(2)}`
}
