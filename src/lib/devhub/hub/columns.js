/**
 * עמודות הטבלאות של מסך כל האיסויים (§23) ומסך ה-PR (§17): הגדרות, ברירת מחדל, הסתרה וסדר. טהור.
 *
 * - הכותרת (title) נעולה: לא מסתירים אותה.
 * - sortKey מפנה למפתח ב-sorting.js; עמודה בלי sortKey אינה ממוינת בלחיצה על הכותרת.
 * - עמודה חדשה שנוספה בגרסה מאוחרת ולא נשמרה בהעדפות מצטרפת בסוף, גלויה לפי defaultVisible.
 * - רינדור התא (ClockCell וכד') ב-ItemsTable; כאן רק מטא-דאטה.
 */

/** @typedef {{ id: string, label: string, sortKey?: string, defaultVisible: boolean, locked?: boolean }} ColumnDef */

/** @type {{ issues: ColumnDef[], prs: ColumnDef[] }} */
export const COLUMNS = Object.freeze({
  issues: Object.freeze([
    { id: 'title', label: 'כותרת', sortKey: 'title', defaultVisible: true, locked: true },
    { id: 'number', label: 'מספר', sortKey: 'number', defaultVisible: true },
    { id: 'repoHe', label: 'מאגר', sortKey: 'repo', defaultVisible: true },
    { id: 'repo', label: 'שם מאגר מקורי', defaultVisible: false },
    { id: 'state', label: 'מצב', defaultVisible: false },
    { id: 'status', label: 'סטטוס', sortKey: 'workState', defaultVisible: true },
    { id: 'assignees', label: 'מטפל', defaultVisible: true },
    { id: 'owner', label: 'אחראי ניתוב', defaultVisible: false },
    { id: 'labels', label: 'תגיות', defaultVisible: false },
    { id: 'type', label: 'סוג', defaultVisible: false },
    { id: 'priority', label: 'עדיפות', sortKey: 'priority', defaultVisible: true },
    { id: 'effort', label: 'מאמץ (Effort)', sortKey: 'effort', defaultVisible: false },
    { id: 'version', label: 'גרסת יעד', sortKey: 'targetVersion', defaultVisible: true },
    { id: 'prs', label: 'PRs מקושרים', defaultVisible: true },
    { id: 'prState', label: 'מצב PR', sortKey: 'ci', defaultVisible: false },
    { id: 'created', label: 'פתיחה', sortKey: 'created', defaultVisible: false },
    { id: 'updated', label: 'עדכון אחרון', sortKey: 'updated', defaultVisible: true },
    { id: 'waitingOn', label: 'ממתין ל-', sortKey: 'waitingOn', defaultVisible: true },
    { id: 'area', label: 'תחום', defaultVisible: false },
    { id: 'source', label: 'מקור', defaultVisible: false },
    { id: 'comments', label: 'תגובות', sortKey: 'comments', defaultVisible: false },
  ]),
  prs: Object.freeze([
    { id: 'title', label: 'כותרת', sortKey: 'title', defaultVisible: true, locked: true },
    { id: 'number', label: 'מספר', sortKey: 'number', defaultVisible: true },
    { id: 'repoHe', label: 'מאגר', sortKey: 'repo', defaultVisible: true },
    { id: 'author', label: 'מחבר', defaultVisible: true },
    { id: 'assignees', label: 'מוקצה', defaultVisible: false },
    { id: 'reviewers', label: 'סוקרים', defaultVisible: true },
    { id: 'draft', label: 'טיוטה', defaultVisible: false },
    { id: 'ci', label: 'בדיקות', sortKey: 'ci', defaultVisible: true },
    { id: 'review', label: 'סקירה', defaultVisible: true },
    { id: 'conflicts', label: 'התנגשויות', defaultVisible: true },
    { id: 'issues', label: 'איסויים מקושרים', defaultVisible: true },
    { id: 'dependsOn', label: 'תלוי ב-PR', defaultVisible: false },
    { id: 'version', label: 'גרסת יעד', sortKey: 'targetVersion', defaultVisible: false },
    { id: 'waitingOn', label: 'ממתין ל-', sortKey: 'waitingOn', defaultVisible: true },
    { id: 'idle', label: 'זמן המתנה', sortKey: 'idle', defaultVisible: true },
    { id: 'source', label: 'מקור', defaultVisible: false },
    { id: 'updated', label: 'עדכון אחרון', sortKey: 'updated', defaultVisible: false },
  ]),
})

const defs = (kind) => COLUMNS[kind] || COLUMNS.issues
const idsOf = (kind) => defs(kind).map((c) => c.id)
const lockedIds = (kind) => defs(kind).filter((c) => c.locked).map((c) => c.id)

/** @returns {{ order: string[], hidden: string[] }} */
export function defaultColumns(kind) {
  return { order: idsOf(kind), hidden: defs(kind).filter((c) => !c.defaultVisible).map((c) => c.id) }
}

/** הגדרת עמודות תקינה מקלט לא אמין (העדפות שמורות): מזהים זרים נזרקים, חסרים מצטרפים בסוף */
export function normalizeColumns(kind, raw) {
  const known = new Set(idsOf(kind))
  const r = raw && typeof raw === 'object' ? raw : {}
  const saved = []
  for (const id of Array.isArray(r.order) ? r.order : []) if (known.has(id) && !saved.includes(id)) saved.push(id)
  const missing = idsOf(kind).filter((id) => !saved.includes(id))
  const locked = new Set(lockedIds(kind))
  const hidden = [
    ...(Array.isArray(r.hidden) ? r.hidden : []).filter((id) => known.has(id) && !locked.has(id)),
    ...missing.filter((id) => !defs(kind).find((c) => c.id === id).defaultVisible),
  ]
  return { order: [...saved, ...missing], hidden: [...new Set(hidden)] }
}

/** העמודות הגלויות, בסדר שנבחר */
export function visibleColumns(kind, cols) {
  const byId = new Map(defs(kind).map((c) => [c.id, c]))
  const hidden = new Set(cols.hidden)
  return cols.order.filter((id) => byId.has(id) && !hidden.has(id)).map((id) => byId.get(id))
}

/** הצגה / הסתרה של עמודה (עמודה נעולה או לא מוכרת — בלי שינוי) */
export function toggleColumn(kind, cols, id) {
  if (!idsOf(kind).includes(id) || lockedIds(kind).includes(id)) return cols
  return { ...cols, hidden: cols.hidden.includes(id) ? cols.hidden.filter((h) => h !== id) : [...cols.hidden, id] }
}

/** הזזת עמודה צעד אחד בכל פעם (delta שלילי = קדימה בסדר, כלומר לימין ב-RTL); לא עוברת מעל עמודה נעולה */
export function moveColumn(kind, cols, id, delta) {
  const order = [...cols.order]
  let i = order.indexOf(id)
  if (i === -1 || lockedIds(kind).includes(id)) return cols
  const step = Math.sign(delta)
  for (let n = Math.abs(delta); n > 0; n -= 1) {
    const j = i + step
    if (j < 0 || j >= order.length || lockedIds(kind).includes(order[j])) break
    ;[order[i], order[j]] = [order[j], order[i]]
    i = j
  }
  return order.join() === cols.order.join() ? cols : { ...cols, order }
}
