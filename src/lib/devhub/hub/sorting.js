/**
 * מיון רב-מפתחי של שורות WorkItem (§25–26 במפרט). טהור.
 *
 * ברירת המחדל: סדר גרסת יעד, עדיפות, מצב עבודה, תאריך עדכון (החדש קודם). המשתמש יכול להחליף את המפתחות והכיוונים
 * (עד 4). ערך חסר (בלי גרסה, בלי עדיפות...) תמיד בסוף, בכל כיוון. תיקו אחרון: מאגר ואז מספר, כך שהסדר יציב.
 * מיון גרסת היעד נשען על versions.js (לא משווה עיוור בין מאגרים).
 */
import { compareHe, compareNormalized, norm } from '../heNormalize.js'
import { PRIORITIES } from '../projectFields.js'
import { EFFORT_ORDER } from './labels.js'
import { createTargetVersionComparator } from './versions.js'

/** מצב עבודה: מה שכבר בתנועה קודם, ואז מה שממתין, ובסוף מה שהסתיים */
export const WORK_STATE_ORDER = Object.freeze(['בעבודה', 'בסקירה', 'מוכן לטיפול', 'ממתין למידע', 'ממתין לסיווג', 'מוזג – טרם שוחרר', 'הושלם'])
const CI_ORDER = ['failing', 'pending', 'unknown', 'none', 'passing']
const WAITING_ORDER = ['maintainer', 'reviewer', 'author', 'ci', 'triage', 'info', 'release', 'none']
const MAX_KEYS = 4

const index = (order, v) => (v == null ? null : order.indexOf(v) === -1 ? order.length : order.indexOf(v))
const time = (iso) => (iso ? Date.parse(iso) : null)
const ciOf = (it) => (it.kind === 'pr' ? it.ci : (it.linkedPrs || []).find((p) => p.state === 'open' && !p.merged)?.ci ?? null)
const num = (a, b) => a - b

/**
 * @type {Record<string, { label: string, defaultDir: 'asc'|'desc', get?: (it: object) => any, cmp?: (a: any, b: any) => number, custom?: true }>}
 */
export const SORT_KEYS = Object.freeze({
  targetVersion: { label: 'גרסת יעד', defaultDir: 'asc', custom: true },
  priority: { label: 'עדיפות', defaultDir: 'asc', get: (it) => index(PRIORITIES.map((p) => p.value), it.priority), cmp: num },
  workState: { label: 'מצב עבודה', defaultDir: 'asc', get: (it) => index(WORK_STATE_ORDER, it.status), cmp: num },
  updated: { label: 'עדכון אחרון', defaultDir: 'desc', get: (it) => time(it.updatedAt), cmp: num },
  created: { label: 'תאריך פתיחה', defaultDir: 'desc', get: (it) => time(it.createdAt), cmp: num },
  closed: { label: 'תאריך סגירה', defaultDir: 'desc', get: (it) => time(it.closedAt), cmp: num },
  title: { label: 'כותרת', defaultDir: 'asc', get: (it) => it.title || null, cmp: compareHe, prep: norm, prepCmp: compareNormalized },
  repo: { label: 'מאגר', defaultDir: 'asc', get: (it) => it.repoHe || it.repo || null, cmp: compareHe, prep: norm, prepCmp: compareNormalized },
  number: { label: 'מספר', defaultDir: 'asc', get: (it) => it.number ?? null, cmp: num },
  comments: { label: 'תגובות', defaultDir: 'desc', get: (it) => it.commentsCount ?? null, cmp: num },
  effort: { label: 'Effort', defaultDir: 'asc', get: (it) => index(EFFORT_ORDER, it.effort), cmp: num },
  waitingOn: { label: 'ממתין ל-', defaultDir: 'asc', get: (it) => index(WAITING_ORDER, it.waitingOn), cmp: num },
  ci: { label: 'מצב בדיקות', defaultDir: 'asc', get: (it) => index(CI_ORDER, ciOf(it)), cmp: num },
  idle: { label: 'זמן המתנה', defaultDir: 'desc', get: (it) => it.idleDays ?? null, cmp: num },
})

export const DEFAULT_SORT = Object.freeze([
  Object.freeze({ key: 'targetVersion', dir: 'asc' }),
  Object.freeze({ key: 'priority', dir: 'asc' }),
  Object.freeze({ key: 'workState', dir: 'asc' }),
  Object.freeze({ key: 'updated', dir: 'desc' }),
])

/** מפרט מיון תקין מקלט לא אמין; ריק או לא תקין — ברירת המחדל */
export function normalizeSort(raw) {
  const out = []
  for (const s of Array.isArray(raw) ? raw : []) {
    const def = s && Object.hasOwn(SORT_KEYS, s.key) ? SORT_KEYS[s.key] : null
    if (!def || out.some((x) => x.key === s.key)) continue
    out.push({ key: s.key, dir: s.dir === 'asc' || s.dir === 'desc' ? s.dir : def.defaultDir })
    if (out.length >= MAX_KEYS) break
  }
  return out.length ? out : [...DEFAULT_SORT]
}

/**
 * ממיין עותק. universe — הקבוצה שממנה מחושב דירוג הגרסאות (ברירת מחדל: הפריטים עצמם); מעבירים את כל הפריטים הנטענים
 * כדי שסינון לא ישנה את הסדר היחסי.
 * @param {object[]} items
 * @param {{ key: string, dir?: 'asc'|'desc' }[]} [spec]
 * @param {{ universe?: object[] }} [opts]
 */
export function sortWorkItems(items, spec = DEFAULT_SORT, { universe = items } = {}) {
  // ערך המיון של כל פריט (פענוח תאריך, נרמול עברית) מחושב פעם אחת לכל מפתח — לא בכל השוואה (n·log n פעמים; על אלפי פריטים זה
  // ההבדל בין עשרות לעשרות-אלפי פעולות). ההשוואה עצמה ללא שינוי.
  const keys = normalizeSort(spec).map(({ key, dir }) => {
    const def = SORT_KEYS[key]
    if (def.custom) {
      const cmp = createTargetVersionComparator(universe, { dir })
      return (a, b) => cmp(a, b)
    }
    const sign = dir === 'desc' ? -1 : 1
    const cmp = def.prepCmp || def.cmp
    const cache = new Map()
    const valueOf = (it) => {
      if (cache.has(it)) return cache.get(it)
      const raw = def.get(it)
      const v = raw == null || !def.prep ? raw : def.prep(raw)
      cache.set(it, v)
      return v
    }
    return (a, b) => {
      const va = valueOf(a)
      const vb = valueOf(b)
      if (va == null || vb == null) return va == null && vb == null ? 0 : va == null ? 1 : -1
      return sign * cmp(va, vb)
    }
  })
  return [...items].sort((a, b) => {
    for (const cmp of keys) {
      const c = cmp(a, b)
      if (c) return c
    }
    const ra = String(a.repo || '')
    const rb = String(b.repo || '')
    return ra === rb ? (a.number ?? 0) - (b.number ?? 0) : ra < rb ? -1 : 1
  })
}

/**
 * לחיצה על כותרת עמודה: עמודה שאינה ראשית הופכת לראשית (הראשית הקודמת הופכת למשנית, עד 4 מפתחות); לחיצה על הראשית
 * הופכת את הכיוון שלה. מפתח לא מוכר — בלי שינוי.
 */
export function toggleSort(spec, key) {
  if (!Object.hasOwn(SORT_KEYS, key)) return spec
  const current = normalizeSort(spec)
  const i = current.findIndex((s) => s.key === key)
  if (i === 0) return [{ key, dir: current[0].dir === 'asc' ? 'desc' : 'asc' }, ...current.slice(1)]
  const head = i > 0 ? current[i] : { key, dir: SORT_KEYS[key].defaultDir }
  return [head, ...current.filter((s) => s.key !== key)].slice(0, MAX_KEYS)
}
