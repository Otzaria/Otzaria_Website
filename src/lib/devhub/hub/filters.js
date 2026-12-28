/**
 * מנוע הסינון של כל ה-issues וכל ה-PR (§25 במפרט). טהור, רץ בצד הלקוח על שורות WorkItem שכבר סוננו להרשאה בשרת.
 *
 * סמנטיקה: בין סוגי מסננים — וגם (AND); בתוך סוג עם כמה ערכים — או (OR). "none" הוא "בלי ערך" (עדיפות, סטטוס,
 * Effort, גרסה, סוג, תחום, אחראי ניתוב). "ללא מטפל" + מטפלים נבחרים = או ביניהם. "@me" במטפלים הוא הצופה עצמו (כך שכתובת
 * משותפת לא נושאת את שם המשתמש של מי ששיתף). noPr חל על issues בלבד. לוגינים מושווים בלי תלות באותיות.
 */
import { createMatcher } from '../heNormalize.js'
import { PRIORITIES, PROJECT_AREAS, PROJECT_STATUSES } from '../projectFields.js'
import { EFFORT_ORDER, WAITING_ON_LABELS } from './labels.js'
import { compareVersions, parseVersion } from './versions.js'

export const NONE = 'none'
export const ME = '@me'
const STATES = ['open', 'closed', 'merged', 'all']
export const PR_STATE_VALUES = Object.freeze(['none', 'draft', 'open', 'merged', 'closed'])
export const CI_VALUES = Object.freeze(['failing', 'pending', 'unknown', 'none', 'passing'])
export const SOURCE_VALUES = Object.freeze(['human', 'automation', 'agent', 'unknown'])
export const WAITING_VALUES = Object.freeze(Object.keys(WAITING_ON_LABELS))
const LOGIN = /^(@me|[A-Za-z0-9-]{1,39})$/
const DATE = /^\d{4}-\d{2}-\d{2}$/
const MAX_LIST = 50
const MAX_TEXT = 100

const FREE_LISTS = ['labels', 'types', 'areas', 'priorities', 'efforts', 'versions', 'statuses']
const LOGIN_LISTS = ['assignees', 'owners']
const ENUM_LISTS = { prStates: PR_STATE_VALUES, ciStates: CI_VALUES, sources: SOURCE_VALUES, waitingOn: WAITING_VALUES }
const DATE_FIELDS = ['createdFrom', 'createdTo', 'updatedFrom', 'updatedTo', 'closedFrom', 'closedTo']

export const DEFAULT_FILTERS = Object.freeze({
  q: '', state: 'open', assignees: [], noAssignee: false, owners: [], labels: [], labelsMode: 'any', types: [], areas: [],
  priorities: [], efforts: [], versions: [], statuses: [], prStates: [], ciStates: [], sources: [], waitingOn: [],
  blocked: null, noPr: false, createdFrom: null, createdTo: null, updatedFrom: null, updatedTo: null, closedFrom: null, closedTo: null,
})

const cleanList = (raw, ok) => {
  const out = []
  for (const v of Array.isArray(raw) ? raw : []) {
    if (typeof v === 'string' && ok(v) && !out.includes(v)) out.push(v)
    if (out.length >= MAX_LIST) break
  }
  return out
}
const validDate = (v) => typeof v === 'string' && DATE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v)

/** מסננים בטוחים מקלט לא אמין (כתובת, העדפות שמורות): ערכים זרים נזרקים, רשימות מוגבלות */
export function normalizeFilters(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const out = { ...DEFAULT_FILTERS }
  out.q = typeof r.q === 'string' ? r.q.slice(0, 200) : ''
  out.state = STATES.includes(r.state) ? r.state : 'open'
  out.noAssignee = r.noAssignee === true
  out.noPr = r.noPr === true
  out.labelsMode = r.labelsMode === 'all' ? 'all' : 'any'
  out.blocked = r.blocked === true ? true : r.blocked === false ? false : null
  for (const k of LOGIN_LISTS) out[k] = cleanList(r[k], (v) => LOGIN.test(v))
  for (const k of FREE_LISTS) out[k] = cleanList(r[k], (v) => v.length > 0 && v.length <= MAX_TEXT)
  for (const [k, allowed] of Object.entries(ENUM_LISTS)) out[k] = cleanList(r[k], (v) => allowed.includes(v))
  for (const k of DATE_FIELDS) out[k] = validDate(r[k]) ? r[k] : null
  return out
}

/** כמה מסננים פעילים (state בברירת המחדל "פתוחים" אינו נספר) */
export function countActiveFilters(f) {
  let n = 0
  if (f.q) n += 1
  if (f.state !== 'open') n += 1
  for (const k of [...LOGIN_LISTS, ...FREE_LISTS, ...Object.keys(ENUM_LISTS)]) if (f[k].length) n += 1
  if (f.noAssignee) n += 1
  if (f.noPr) n += 1
  if (f.blocked !== null) n += 1
  for (const [a, b] of [['createdFrom', 'createdTo'], ['updatedFrom', 'updatedTo'], ['closedFrom', 'closedTo']]) if (f[a] || f[b]) n += 1
  return n
}

const lower = (s) => String(s || '').toLowerCase()

function prStateOf({ merged, state, draft }) {
  if (merged) return 'merged'
  return state === 'open' ? (draft ? 'draft' : 'open') : 'closed'
}
const prStatesOf = (item) => (item.kind === 'pr' ? [prStateOf(item)] : item.linkedPrs?.length ? item.linkedPrs.map(prStateOf) : [NONE])
const ciStatesOf = (item) => (item.kind === 'pr' ? [item.ci] : (item.linkedPrs || []).filter((p) => p.state === 'open' && !p.merged).map((p) => p.ci))

function inRange(iso, from, to) {
  if (!from && !to) return true
  const t = iso ? Date.parse(iso) : NaN
  if (Number.isNaN(t)) return false
  if (from && t < Date.parse(`${from}T00:00:00Z`)) return false
  if (to && t > Date.parse(`${to}T23:59:59.999Z`)) return false
  return true
}

/** מתאם לשאילתה אחת — מהודר פעם אחת לכל סינון (לא לכל פריט): מספר ("#12"), או חיפוש טקסט חופשי בשדות הפריט */
function queryMatcher(q) {
  const query = q.trim()
  if (!query) return () => true
  const num = /^#?(\d+)$/.exec(query)
  if (num) return (item) => String(item.number) === num[1]
  const text = createMatcher(query)
  return (item) => text([item.title, item.repo, item.repoHe, item.author, item.key, ...(item.labels || [])].filter(Boolean).join(' '))
}

const stateOk = (item, state) => {
  if (state === 'all') return true
  if (state === 'open') return item.state === 'open'
  if (state === 'merged') return item.merged === true
  return item.state === 'closed' && !(item.kind === 'pr' && item.merged)
}

/** ערך יחיד מול רשימת בחירה; none = בלי ערך */
const pick = (list, value) => !list.length || (value ? list.includes(value) : list.includes(NONE))

/**
 * @param {object[]} items  WorkItem
 * @param {ReturnType<typeof normalizeFilters>} f
 * @param {{ viewerLogin?: string|null }} [ctx]
 */
export function applyFilters(items, f, { viewerLogin = null } = {}) {
  const wantAssignees = new Set(f.assignees.map((a) => (a === ME ? (viewerLogin ? lower(viewerLogin) : null) : lower(a))).filter(Boolean))
  const wantOwners = new Set(f.owners.map(lower))
  const wantLabels = f.labels.map(lower)
  const matchesQuery = queryMatcher(f.q)
  return items.filter((item) => {
    if (!stateOk(item, f.state)) return false
    if (!matchesQuery(item)) return false
    if (f.assignees.length || f.noAssignee) {
      const mine = (item.assignees || []).some((a) => wantAssignees.has(lower(a)))
      if (!(mine || (f.noAssignee && !(item.assignees || []).length))) return false
    }
    if (wantOwners.size && !((item.maintainers || []).length ? item.maintainers.some((m) => wantOwners.has(lower(m.login))) : wantOwners.has(NONE))) return false
    if (wantLabels.length) {
      const have = new Set((item.labels || []).map(lower))
      if (!(f.labelsMode === 'all' ? wantLabels.every((l) => have.has(l)) : wantLabels.some((l) => have.has(l)))) return false
    }
    if (!pick(f.types, item.issueType) || !pick(f.areas, item.area) || !pick(f.priorities, item.priority)
      || !pick(f.efforts, item.effort) || !pick(f.statuses, item.status) || !pick(f.versions, item.milestone?.title)) return false
    if (f.prStates.length && !prStatesOf(item).some((s) => f.prStates.includes(s))) return false
    if (f.ciStates.length && !ciStatesOf(item).some((s) => f.ciStates.includes(s))) return false
    if (f.sources.length && !f.sources.includes(item.source)) return false
    if (f.waitingOn.length && !f.waitingOn.includes(item.waitingOn)) return false
    if (f.blocked !== null && Boolean(item.blocked) !== f.blocked) return false
    if (f.noPr && item.kind === 'issue' && item.linkedPrs?.length) return false
    return inRange(item.createdAt, f.createdFrom, f.createdTo) && inRange(item.updatedAt, f.updatedFrom, f.updatedTo)
      && inRange(item.closedAt, f.closedFrom, f.closedTo)
  })
}

// ===== סיכומי אפשרויות לבוררים =====

function tally(items, valuesOf, { none = false } = {}) {
  const counts = new Map()
  let missing = 0
  for (const it of items) {
    const values = [...new Set(valuesOf(it).filter(Boolean))]
    if (!values.length) missing += 1
    for (const v of values) counts.set(v, (counts.get(v) || 0) + 1)
  }
  return { counts, missing: none ? missing : 0 }
}

const byCount = (a, b) => b.count - a.count || String(a.value).localeCompare(String(b.value), 'he')
const orderBy = (order) => (a, b) => {
  const ra = order.indexOf(a.value)
  const rb = order.indexOf(b.value)
  return (ra === -1 ? order.length : ra) - (rb === -1 ? order.length : rb) || String(a.value).localeCompare(String(b.value), 'he')
}
function entries(t, sorter) {
  const out = [...t.counts].map(([value, count]) => ({ value, count })).sort(sorter)
  if (t.missing) out.push({ value: NONE, count: t.missing })
  return out
}
function versionSorter(a, b) {
  const pa = parseVersion(a.value)
  const pb = parseVersion(b.value)
  if (pa && pb) return compareVersions(pa, pb) || a.value.localeCompare(b.value)
  if (pa || pb) return pa ? -1 : 1
  return a.value.localeCompare(b.value, 'he')
}

/** אפשרויות הבוררים והספירות — רק מהפריטים שהועברו (שכבר סוננו להרשאה), כך שאין ספירה שחושפת מאגר שלא נראה */
export function filterFacets(items) {
  const one = (key) => (it) => [it[key]]
  return {
    assignees: entries(tally(items, (it) => it.assignees || []), byCount),
    owners: entries(tally(items, (it) => (it.maintainers || []).map((m) => m.login), { none: true }), byCount),
    labels: entries(tally(items, (it) => it.labels || []), byCount),
    types: entries(tally(items, one('issueType'), { none: true }), byCount),
    areas: entries(tally(items, one('area'), { none: true }), orderBy(PROJECT_AREAS)),
    priorities: entries(tally(items, one('priority'), { none: true }), orderBy(PRIORITIES.map((p) => p.value))),
    efforts: entries(tally(items, one('effort'), { none: true }), orderBy(EFFORT_ORDER)),
    versions: entries(tally(items, (it) => [it.milestone?.title], { none: true }), versionSorter),
    statuses: entries(tally(items, one('status'), { none: true }), orderBy(PROJECT_STATUSES)),
    prStates: entries(tally(items, prStatesOf), orderBy(PR_STATE_VALUES)),
    ciStates: entries(tally(items, ciStatesOf), orderBy(CI_VALUES)),
    sources: entries(tally(items, one('source')), orderBy(SOURCE_VALUES)),
    waitingOn: entries(tally(items, one('waitingOn')), orderBy(WAITING_VALUES)),
  }
}
