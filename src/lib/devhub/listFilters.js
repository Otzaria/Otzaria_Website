/**
 * סינון ומיון של רשימות GitHub באזור המפתחים (משימות, PR, תורים) — טהור, משמש בצד הלקוח.
 */
import { matches } from './heNormalize.js'
import { priorityRank } from './projectFields.js'

/** חיפוש עברי/אנגלי בכותרת, במאגר (גם בשמו העברי), בכותב, בתוויות ובמספר (#123 או 123) */
export function matchesItem(item, q, names = {}) {
  const query = String(q || '').trim()
  if (!query) return true
  const num = /^#?(\d+)$/.exec(query)
  if (num) return String(item.number) === num[1]
  return matches([item.title, item.repo, names[item.repo], item.author, ...(item.labels || [])].filter(Boolean).join(' '), query)
}

export const ITEM_SORTS = Object.freeze({
  updated: { label: 'עודכן לאחרונה', cmp: (a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')) },
  created: { label: 'החדשים קודם', cmp: (a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) },
  oldest: { label: 'הוותיקים קודם', cmp: (a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')) },
  comments: { label: 'הכי הרבה תגובות', cmp: (a, b) => (b.comments || 0) - (a.comments || 0) },
  idle: { label: 'הכי הרבה זמן בלי שינוי', cmp: (a, b) => (b.idleDays ?? -1) - (a.idleDays ?? -1) },
  age: { label: 'הוותיקים קודם', cmp: (a, b) => (b.ageDays ?? -1) - (a.ageDays ?? -1) },
  priority: { label: 'עדיפות (דחוף קודם)', cmp: (a, b) => priorityRank(a.priority) - priorityRank(b.priority) },
})

/** אפשרויות מיון לבורר מתוך מפתחות נבחרים */
export const sortOptions = (keys) => keys.map((value) => ({ value, label: ITEM_SORTS[value].label }))

/** מיון יציב שאינו משנה את המקור; מפתח לא מוכר — בלי שינוי סדר */
export function sortItems(items, key) {
  const s = ITEM_SORTS[key]
  return s ? [...items].sort((a, b) => s.cmp(a, b) || a.number - b.number) : [...items]
}

/** אפשרויות "מאגר" לבורר, עם מונה, לפי השם העברי כשיש */
export function repoOptions(items, names = {}) {
  const counts = new Map()
  for (const it of items) if (it.repo) counts.set(it.repo, (counts.get(it.repo) || 0) + 1)
  return [...counts].map(([value, count]) => ({ value, label: names[value] || value, hint: names[value] ? value : undefined, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
}

/** ערך מסנן שפירושו "בלי ערך" (למשל issue בלי עדיפות) */
export const NONE = 'none'
const pass = (want, value) => !want || (want === NONE ? !value : value === want)

/**
 * סינון אחיד לרשימות: מאגר, תחום, עדיפות, מצב (Status של לוח העבודה), תווית וחיפוש. ערך ריק = בלי סינון.
 * @param {object[]} items
 * @param {{ repo?:string|null, area?:string|null, priority?:string|null, status?:string|null, label?:string|null, q?:string }} f
 */
export function filterItems(items, { repo = null, area = null, priority = null, status = null, label = null, q = '' } = {}, names = {}) {
  return items.filter((it) => pass(repo, it.repo) && pass(area, it.area) && pass(priority, it.priority) && pass(status, it.status)
    && (!label || (it.labels || []).includes(label)) && matchesItem(it, q, names))
}

/**
 * אפשרויות לבורר מתוך שדה (עם מונה); order — סדר קבוע לערכים ידועים; noneLabel — מוסיף "בלי ערך" כשיש כאלה.
 * @returns {{value:string, label:string, count:number}[]}
 */
export function valueOptions(items, key, { order = [], labelOf = (v) => v, noneLabel = null } = {}) {
  const counts = new Map()
  let none = 0
  for (const it of items) {
    const v = it[key]
    if (v) counts.set(v, (counts.get(v) || 0) + 1)
    else none += 1
  }
  const rank = (v) => { const i = order.indexOf(v); return i === -1 ? order.length : i }
  const out = [...counts].map(([value, count]) => ({ value, label: labelOf(value), count }))
    .sort((a, b) => rank(a.value) - rank(b.value) || String(a.label).localeCompare(String(b.label), 'he'))
  if (noneLabel && none) out.push({ value: NONE, label: noneLabel, count: none })
  return out
}
