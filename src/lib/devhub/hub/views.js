/**
 * העדפות אישיות של מרכז העבודה — רק של הצופה: צפיפות, עמודות, קבוצות מאגרים אישיות, מועדפים, תצוגות שמורות, מסך ראשי וברירת מחדל
 * לכל סוג. נשמרות בחשבון האתר (prefsRoute.js, עם rev ו-409) ובדפדפן (localStorage לפי משתמש) כגיבוי ולמצב לא מקוון. טהור. אין כאן שום נתון מ-GitHub ואין מסד משימות — רק הגדרות תצוגה.
 *
 * הקלט מ-localStorage נחשב לא אמין: parsePrefs מנרמל כל שדה, זורק מה שזר, ומחזיר ברירת מחדל על JSON שבור. מאגר פרטי
 * שנשמר בקבוצה / בתצוגה מסונן בזמן השימוש (resolveScope מול מה שהצופה רואה) ולא נחשף לאחר.
 */
import { defaultColumns, normalizeColumns } from './columns.js'
import { normalizeFilters } from './filters.js'
import { GROUP_LIMITS, REPO_NAME_RE, normalizeScope, sanitizeGroups } from './repoScope.js'
import { normalizeSort } from './sorting.js'

export const PREFS_VERSION = 1
export const PREFS_LIMITS = Object.freeze({ bytes: 200_000, views: 20, nameLength: 60 })
export const DENSITIES = Object.freeze(['dense', 'expanded'])
/** המסך הראשי המועדף של מרכז העבודה (hub = דף הבית). מזהה בלבד — לא נתיב: הנתיב נגזר ב-hubHomePath */
export const HUB_HOMES = Object.freeze(['hub', 'issues', 'prs', 'mine', 'free-tasks'])
const HOME_PATHS = Object.freeze({ hub: '/library/developers/hub', issues: '/library/developers/issues', prs: '/library/developers/prs', mine: '/library/developers/mine', 'free-tasks': '/library/developers/free-tasks' })
export const hubHomePath = (home) => HOME_PATHS[HUB_HOMES.includes(home) ? home : 'hub']
const ID = /^[A-Za-z0-9_-]{1,40}$/

export function defaultPrefs() {
  return {
    v: PREFS_VERSION,
    density: 'dense',
    home: 'hub',
    defaults: { issues: null, prs: null },
    columns: { issues: defaultColumns('issues'), prs: defaultColumns('prs') },
    groups: [],
    favorites: [],
    views: { issues: [], prs: [] },
  }
}

/** מפתח האחסון, נפרד לכל משתמש (מחשב משותף); מזהה עם תווים חריגים מנוקה */
export const prefsKey = (userId) => `devhub.hub.prefs.v${PREFS_VERSION}:${userId ? String(userId).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64) || 'anonymous' : 'anonymous'}`

/** מצב תצוגה (מאגרים + מסננים + מיון) תקין מקלט לא אמין */
export function normalizeViewState(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  return { scope: normalizeScope(r.scope), filters: normalizeFilters(r.filters), sort: normalizeSort(r.sort) }
}

function sanitizeViews(raw) {
  const out = []
  for (const v of Array.isArray(raw) ? raw : []) {
    if (!v || typeof v.id !== 'string' || !ID.test(v.id) || typeof v.name !== 'string' || out.some((x) => x.id === v.id)) continue
    const name = v.name.trim().slice(0, PREFS_LIMITS.nameLength)
    if (!name) continue
    out.push({ id: v.id, name, state: normalizeViewState(v.state) })
    if (out.length >= PREFS_LIMITS.views) break
  }
  return out
}

/** ברירת מחדל לסוג (מאגרים + מסננים + מיון), או null */
const sanitizeDefault = (raw) => (raw && typeof raw === 'object' && !Array.isArray(raw) ? normalizeViewState(raw) : null)

/** @param {string|object|null|undefined} input  מחרוזת JSON (מ-localStorage / מהשרת) או אובייקט */
export function parsePrefs(input) {
  let raw = input
  if (typeof input === 'string') {
    if (input.length > PREFS_LIMITS.bytes) return defaultPrefs()
    try { raw = JSON.parse(input) } catch { return defaultPrefs() }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaultPrefs()
  const favorites = []
  for (const n of Array.isArray(raw.favorites) ? raw.favorites : []) {
    if (typeof n === 'string' && REPO_NAME_RE.test(n) && !favorites.some((f) => f.toLowerCase() === n.toLowerCase())) favorites.push(n)
    if (favorites.length >= GROUP_LIMITS.repos) break
  }
  return {
    v: PREFS_VERSION,
    density: DENSITIES.includes(raw.density) ? raw.density : 'dense',
    home: HUB_HOMES.includes(raw.home) ? raw.home : 'hub',
    defaults: { issues: sanitizeDefault(raw.defaults?.issues), prs: sanitizeDefault(raw.defaults?.prs) },
    columns: { issues: normalizeColumns('issues', raw.columns?.issues), prs: normalizeColumns('prs', raw.columns?.prs) },
    groups: sanitizeGroups(raw.groups),
    favorites,
    views: { issues: sanitizeViews(raw.views?.issues), prs: sanitizeViews(raw.views?.prs) },
  }
}

export const serializePrefs = (prefs) => JSON.stringify(prefs)

const defaultId = () => `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/**
 * הוספה או עדכון (לפי id) של תצוגה שמורה.
 * @throws {Error} שם ריק או חריגה ממספר התצוגות
 */
export function upsertView(views, input, { makeId = defaultId } = {}) {
  const name = String(input?.name ?? '').trim().slice(0, PREFS_LIMITS.nameLength)
  if (!name) throw new Error('view name required')
  const state = normalizeViewState(input?.state)
  const index = input?.id ? views.findIndex((v) => v.id === input.id) : -1
  if (index >= 0) return views.map((v, i) => (i === index ? { id: v.id, name, state } : v))
  if (views.length >= PREFS_LIMITS.views) throw new Error('view limit reached')
  return [...views, { id: makeId(), name, state }]
}

export function removeView(views, id) {
  return views.some((v) => v.id === id) ? views.filter((v) => v.id !== id) : views
}
