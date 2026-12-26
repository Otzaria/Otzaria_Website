/**
 * מזהים ותוויות בעברית של סטטוסי ה-Issue המובנים של GitHub, שלבי הטיפול ב-PR, ושדה "ממתין ל-" — במקום אחד, לא inline.
 * המזהה המקורי (id) נשמר תמיד כפי ש-GitHub קורא לו; העברית היא תצוגה בלבד.
 *
 * חשוב: Done / Not planned / Duplicate סוגרים issue בפועל (closes:true). מנוע ההתקדמות אינו פולט מעבר אליהם
 * אוטומטית — רק הצעה לאישור אדם.
 */
export const NATIVE_STATUSES = Object.freeze({
  BACKLOG: { key: 'BACKLOG', id: 'Backlog', he: 'צבר', closes: false },
  TODO: { key: 'TODO', id: 'Todo', he: 'לביצוע', closes: false },
  IN_PROGRESS: { key: 'IN_PROGRESS', id: 'In progress', he: 'בעבודה', closes: false },
  IN_REVIEW: { key: 'IN_REVIEW', id: 'In review', he: 'בסקירה', closes: false },
  DONE: { key: 'DONE', id: 'Done', he: 'הושלם', closes: true },
  NOT_PLANNED: { key: 'NOT_PLANNED', id: 'Not planned', he: 'לא מתוכנן', closes: true },
  DUPLICATE: { key: 'DUPLICATE', id: 'Duplicate', he: 'כפילות', closes: true },
})

/** מפתח פנימי לפי המזהה המקורי של GitHub ("In progress" → IN_PROGRESS); לא מוכר — null */
export function nativeKeyFromId(id) {
  if (typeof id !== 'string') return null
  const norm = id.trim().toLowerCase().replace(/[\s_-]+/g, ' ')
  return Object.values(NATIVE_STATUSES).find((s) => s.id.toLowerCase() === norm)?.key ?? null
}
export const isClosingNative = (key) => Boolean(NATIVE_STATUSES[key]?.closes)

/** מיפוי הסטטוס המובנה לערך Status של לוח העבודה (projectFields.PROJECT_STATUSES) — לארגון שבו היכולת המובנית אינה זמינה */
export const PROJECT_STATUS_FOR = Object.freeze({
  BACKLOG: 'ממתין לסיווג', TODO: 'מוכן לטיפול', IN_PROGRESS: 'בעבודה', IN_REVIEW: 'בסקירה', DONE: 'הושלם', NOT_PLANNED: null, DUPLICATE: null,
})
export const PROJECT_STATUS_AWAITING_INFO = 'ממתין למידע'
export const PROJECT_STATUS_MERGED_UNRELEASED = 'מוזג – טרם שוחרר'

/** שדה "ממתין ל-": נפרד מסטטוס ה-Issue ומסטטוס ה-Project. הקודים המשותפים עם WorkItem.waitingOn נשארים כפי שהם */
export const WAITING_FOR = Object.freeze({
  none: 'לא ממתין',
  triage: 'ממתין לסיווג',
  info: 'ממתין למידע נוסף',
  developer: 'ממתין למפתח שייקח את המשימה',
  author: 'ממתין למחבר',
  reviewer: 'ממתין לסוקר',
  ci: 'ממתין לבדיקות',
  maintainer: 'ממתין להחלטת מתחזק',
  release: 'ממתין להפצה',
  dependency: 'ממתין לתלות שנפתרת',
})

export const PR_STAGES = Object.freeze({
  draft: { id: 'draft', he: 'טיוטה' },
  'waiting-ci': { id: 'waiting-ci', he: 'ממתין לבדיקות' },
  'ci-failed': { id: 'ci-failed', he: 'בדיקות נכשלו' },
  'waiting-review': { id: 'waiting-review', he: 'ממתין לסקירה' },
  'changes-requested': { id: 'changes-requested', he: 'נדרשו שינויים' },
  'waiting-author': { id: 'waiting-author', he: 'ממתין למחבר' },
  'needs-base-update': { id: 'needs-base-update', he: 'ממתין לעדכון מול ענף הבסיס' },
  conflicts: { id: 'conflicts', he: 'התנגשויות' },
  'merge-candidate': { id: 'merge-candidate', he: 'מועמד למיזוג' },
  merged: { id: 'merged', he: 'מוזג' },
  closed: { id: 'closed', he: 'נסגר ללא מיזוג' },
})

export const waitingFor = (code) => ({ code, he: WAITING_FOR[code] ?? WAITING_FOR.none })
