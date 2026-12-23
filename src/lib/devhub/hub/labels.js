/**
 * תוויות בעברית לכל הערכים הקבועים של מסכי כל ה-issues וכל ה-PR — במקום אחד, לא inline ברכיבים (חוזה WorkItem).
 * ערכי התווית של סדר העבודה, העדיפות והתחום עצמם נשארים ב-projectFields.js (מקור אחד).
 */
export const SOURCE_LABELS = Object.freeze({ human: 'אדם', automation: 'אוטומציה', agent: 'סוכן', unknown: 'לא ידוע' })
export const SOURCE_BASIS_LABELS = Object.freeze({
  'author-type': 'לפי סוג החשבון', login: 'לפי שם המשתמש', branch: 'לפי שם הענף', none: 'ללא ראיה',
})

export const ITEM_STATE_LABELS = Object.freeze({ open: 'פתוח', closed: 'סגור' })
export const PR_STATE_LABELS = Object.freeze({ open: 'פתוח', draft: 'טיוטה', merged: 'מוזג', closed: 'נסגר ללא מיזוג', none: 'אין PR' })
export const STATE_REASON_LABELS = Object.freeze({ completed: 'הושלם', not_planned: 'לא מתוכנן', duplicate: 'כפילות', reopened: 'נפתח מחדש' })

export const CI_LABELS = Object.freeze({ none: 'אין בדיקות', failing: 'נכשלו', pending: 'רצות', passing: 'עברו', unknown: 'לא ידוע' })
export const REVIEW_DECISION_LABELS = Object.freeze({
  APPROVED: 'אושר', CHANGES_REQUESTED: 'התבקשו שינויים', REVIEW_REQUIRED: 'נדרשת סקירה',
})
export const MERGEABLE_LABELS = Object.freeze({ MERGEABLE: 'ללא התנגשות', CONFLICTING: 'יש התנגשות', UNKNOWN: 'לא ידוע' })

export const WAITING_ON_LABELS = Object.freeze({
  maintainer: 'מתחזק', author: 'כותב', reviewer: 'סוקר', ci: 'בדיקות', release: 'שחרור', triage: 'סיווג', info: 'מידע נוסף', none: 'אף אחד',
})

export const ISSUE_TYPE_LABELS = Object.freeze({ Bug: 'באג', Feature: 'תכונה', Task: 'משימה' })
export const EFFORT_ORDER = Object.freeze(['S', 'M', 'L', 'XL'])
export const EFFORT_LABELS = Object.freeze({ S: 'קטן', M: 'בינוני', L: 'גדול', XL: 'גדול מאוד' })

export const DENSITY_LABELS = Object.freeze({ dense: 'צפופה', expanded: 'מורחבת' })
export const STATE_FILTER_LABELS = Object.freeze({ open: 'פתוחים', closed: 'סגורים', all: 'הכול' })
export const PR_STATE_FILTER_LABELS = Object.freeze({ open: 'פתוחים', merged: 'ממוזגים', closed: 'נסגרו ללא מיזוג', all: 'הכול' })

/** תווית לערך; בלי תווית ידועה — הערך עצמו (לא מומצא), ובלי ערך — מחרוזת ריקה */
export const labelOf = (map, key) => (key == null || key === '' ? '' : map[key] ?? String(key))

/** משפט בעברית להיסטוריית פעילות (בלי שם המבצע; הוא מוצג בנפרד). סוג לא מוכר — מחרוזת ריקה */
export function describeActivity(a) {
  const d = a?.detail || {}
  switch (a?.type) {
    case 'labeled': return `הוסיף את התווית ${d.label}`
    case 'unlabeled': return `הסיר את התווית ${d.label}`
    case 'assigned': return d.assignee ? `שייך את ${d.assignee}` : 'שייך מטפל'
    case 'unassigned': return d.assignee ? `הסיר את השיוך של ${d.assignee}` : 'הסיר שיוך'
    case 'milestoned': return `קבע גרסת יעד ${d.milestone}`
    case 'demilestoned': return `הסיר את גרסת היעד ${d.milestone}`
    case 'closed': return 'סגר'
    case 'reopened': return 'פתח מחדש'
    case 'merged': return 'מיזג'
    case 'readyForReview': return 'סימן כמוכן לסקירה'
    case 'convertedToDraft': return 'החזיר לטיוטה'
    case 'reviewRequested': return d.reviewer ? `ביקש סקירה מ-${d.reviewer}` : 'ביקש סקירה'
    case 'renamed': return `שינה את הכותרת מ"${d.from}" ל"${d.to}"`
    case 'crossReferenced': return `הוזכר ב-${d.ref}`
    default: return ''
  }
}
