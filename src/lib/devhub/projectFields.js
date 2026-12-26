/**
 * לוח העבודה של הארגון ב-GitHub (Project v2 "Otzaria – Work", מספר 2) — שמות השדות והערכים, כפי שהוגדרו
 * בסקר הארגון (implementation/project/project-config.json) ונקראו מה-API ב-29.11.2026. טהור.
 *
 * Status, תחום — שדות בחירה של ה-Project. Priority — שדה issue ברמת הארגון (Issue Field), לא של ה-Project.
 * אזור המפתחים קורא אותם; את הכתיבה (אם תופעל) עושה רק חבילת הפעולות (actions/), מאחורי מתגים.
 */
export const PROJECT_OWNER = 'Otzaria'
export const PROJECT_NUMBER = 2
export const PROJECT_URL = `https://github.com/orgs/${PROJECT_OWNER}/projects/${PROJECT_NUMBER}`

export const STATUS_FIELD = 'Status'
export const AREA_FIELD = 'תחום'
export const WAITING_FIELD = 'ממתין'
export const PRIORITY_FIELD = 'Priority'

/** ערכי Status, לפי סדר הזרימה */
export const PROJECT_STATUSES = Object.freeze([
  'ממתין לסיווג', 'ממתין למידע', 'מוכן לטיפול', 'בעבודה', 'בסקירה', 'מוזג – טרם שוחרר', 'הושלם',
])
export const STATUS_AWAITING_TRIAGE = 'ממתין לסיווג'
export const STATUS_AWAITING_INFO = 'ממתין למידע'
export const STATUS_READY = 'מוכן לטיפול'

/** ערכי התחום (שדה ה-Project) */
export const PROJECT_AREAS = Object.freeze([
  'ליבת התוכנה', 'חיפוש', 'PDF', 'תוספים', 'ספרייה ונתונים', 'קישורים', 'אתר', 'תשתית ו-CI', 'עדכון ופריסה',
  'עיצוב ואייקונים', 'OCR', 'תיעוד',
])

/** עדיפות (שדה ה-issue של הארגון): הערך ב-GitHub → תווית בעברית, מהדחוף לנמוך */
export const PRIORITIES = Object.freeze([
  { value: 'Urgent', label: 'דחוף' },
  { value: 'High', label: 'גבוהה' },
  { value: 'Medium', label: 'בינונית' },
  { value: 'Low', label: 'נמוכה' },
])
export const priorityLabel = (v) => PRIORITIES.find((p) => p.value === v)?.label || v || ''
/** דירוג למיון: דחוף = 0; בלי עדיפות — בסוף */
export const priorityRank = (v) => {
  const i = PRIORITIES.findIndex((p) => p.value === v)
  return i === -1 ? PRIORITIES.length : i
}

/** מזהי שדה העדיפות של הארגון ואפשרויותיו (נקראו מה-API ב-29.11.2026; לכתיבה בלבד — actions/) */
export const PRIORITY_FIELD_ID = 'IFSS_kgDOAj0-Jg'
export const PRIORITY_OPTION_IDS = Object.freeze({
  Urgent: 'IFSSO_kgDOA-sU3A',
  High: 'IFSSO_kgDOA-sU3Q',
  Medium: 'IFSSO_kgDOA-sU3g',
  Low: 'IFSSO_kgDOA-sU3w',
})

/**
 * Effort (שדה issue של הארגון): מזהה השדה נקרא מה-API ב-27.11.2026 (implementation/project/project-config.json).
 * מזהי האפשרויות טרם נקראו — ריק בכוונה: set-effort נכשל סגור (effort_meta) ולא מנחש מזהה. למלא מקריאת ה-API לפני הפעלת הפעולה.
 */
export const EFFORT_FIELD_ID = 'IFSS_kgDOAj0-KQ'
export const EFFORT_VALUES = Object.freeze(['S', 'M', 'L', 'XL'])
export const EFFORT_OPTION_IDS = Object.freeze({})

/** סוגי issue של הארגון (GitHub Issue Types) */
export const ISSUE_TYPES = Object.freeze(['Bug', 'Feature', 'Task'])
