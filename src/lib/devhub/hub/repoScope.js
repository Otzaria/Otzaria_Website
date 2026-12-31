/**
 * בורר המאגרים המשותף לכל מרכז העבודה (§24 במפרט): איזה מאגרים נכללים ב-issues וב-PR. טהור.
 *
 * כלל הברזל: ההרשאה נאכפת *לפני* כל דבר אחר. buildRepoDescriptors מקבל רק מאגרים שהצופה רשאי לראות
 * (canSee, מחושב בשרת מול visibility.js), וכל שאר הפונקציות עובדות רק על המתארים האלה. מאגר שהצופה לא רשאי
 * לראות אינו מופיע באפשרויות, בבחירות שמורות (קבוצות / מועדפים / כתובת), בספירות או בהודעות; ושם כזה זהה
 * במראהו לשם של מאגר שלא קיים.
 *
 * מצבי בחירה (mode): all | repos (יחיד / כמה) | group (קבוצה אישית) | area | maintainer | mine | favorites,
 * ובנוסף activeOnly ו-includeArchived. הדגלים חלים רק על מצבים "כוללים" (all / area / maintainer / mine);
 * בחירה מפורשת (repos / group / favorites) אינה מסוננת — מי שבחר מאגר ארכיוני בשמו, רואה אותו.
 * "המאגרים שלי" ו"לפי מתחזק" נשענים על מתחזקים משוערים מהקטלוג (לפי פעילות, לא רשמי).
 */
import { compareHe, matches } from '../heNormalize.js'
import { GITHUB_LOGIN_RE } from '../visibility.js'

export const REPO_NAME_RE = /^[A-Za-z0-9._-]{1,100}$/
export const SCOPE_MODES = Object.freeze(['all', 'repos', 'group', 'area', 'maintainer', 'mine', 'favorites'])
export const GROUP_LIMITS = Object.freeze({ groups: 20, nameLength: 40, repos: 200 })
// מאגרים שבקטלוג מסומנים כפעילים (kind). "לא דורש תחזוקה שוטפת" ו-Fork — לא פעילים; בלי רשומת קטלוג — פעיל אלא אם ארכיוני
const ACTIVE_KINDS = new Set(['פעיל', 'פעיל/כלי עזר', 'תשתית'])
const FORK_KIND = 'Fork'
const lower = (s) => String(s || '').toLowerCase()

/**
 * @typedef {{ repo: string, heName: string, area: string, technology: string, kind: string|null, private: boolean,
 *   archived: boolean, fork: boolean, active: boolean, maintainers: string[] }} RepoDescriptor
 */

/**
 * מתארי המאגרים שהצופה רשאי לראות, ממוינים בעברית. מקור הקיום — אינדקס מאגרי הארגון החי (orgIndex ממפה שם
 * באותיות קטנות ל-{name, private, archived}); הקטלוג מוסיף רק שם עברי, תחום ומתחזקים משוערים.
 * @param {{ orgIndex: Map<string, {name:string, private:boolean, archived:boolean}>, canSee: (name: string) => boolean, catalogRepos?: object[] }} input
 * @returns {RepoDescriptor[]}
 */
export function buildRepoDescriptors({ orgIndex, canSee, catalogRepos = [] }) {
  const catalog = new Map(catalogRepos.map((r) => [lower(r.repo), r]))
  const out = []
  for (const info of orgIndex.values()) {
    if (!canSee(info.name)) continue
    const c = catalog.get(lower(info.name))
    const kind = c?.kind ?? null
    const fork = info.fork === true || kind === FORK_KIND
    out.push({
      repo: info.name,
      heName: c?.heName || '',
      area: c?.area || '',
      technology: c?.technology || '',
      kind,
      private: Boolean(info.private),
      archived: Boolean(info.archived),
      fork,
      active: !info.archived && !fork && (c ? ACTIVE_KINDS.has(kind) : true),
      maintainers: [...(c?.maintainersUnconfirmed || [])],
    })
  }
  return out.sort((a, b) => compareHe(a.heName || a.repo, b.heName || b.repo) || (a.repo < b.repo ? -1 : 1))
}

/** התאמה בין שמות מאגרים בלי תלות באותיות: שם → השם הקנוני (כפי שב-GitHub) */
function canonicalIndex(descriptors) {
  return new Map(descriptors.map((d) => [lower(d.repo), d.repo]))
}

function uniqueNames(list, max) {
  const seen = new Set()
  const out = []
  for (const n of Array.isArray(list) ? list : []) {
    if (typeof n !== 'string' || !REPO_NAME_RE.test(n) || seen.has(lower(n))) continue
    seen.add(lower(n))
    out.push(n)
    if (out.length >= max) break
  }
  return out
}

/**
 * ScopeSpec בטוח מקלט לא אמין (כתובת, localStorage): ערכים זרים נזרקים, מספר השמות מוגבל.
 * @returns {{ mode: string, repos: string[], group: string|null, area: string|null, maintainer: string|null, activeOnly: boolean, includeArchived: boolean }}
 */
export function normalizeScope(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const text = (v, max) => (typeof v === 'string' && v.trim() && v.length <= max ? v : null)
  return {
    mode: SCOPE_MODES.includes(r.mode) ? r.mode : 'all',
    repos: uniqueNames(r.repos, GROUP_LIMITS.repos),
    group: text(r.group, 64),
    area: text(r.area, 80),
    maintainer: typeof r.maintainer === 'string' && GITHUB_LOGIN_RE.test(r.maintainer) ? r.maintainer : null,
    activeOnly: r.activeOnly === true,
    includeArchived: r.includeArchived === true,
  }
}

/**
 * המאגרים שנבחרו בפועל. רק מתוך descriptors (כלומר רק מה שהצופה רשאי לראות); שם שלא נמצא נזרק בשקט, בלי לדווח
 * "נזרקו N" (שהיה מגלה קיום).
 * @param {ReturnType<typeof normalizeScope>} spec
 * @param {{ descriptors: RepoDescriptor[], groups?: {id:string, repos:string[]}[], favorites?: string[], viewerLogin?: string|null }} ctx
 * @returns {{ repos: string[], count: number }}
 */
export function resolveScope(spec, { descriptors, groups = [], favorites = [], viewerLogin = null }) {
  const canon = canonicalIndex(descriptors)
  const explicit = (names) => uniqueNames(names, Infinity).map((n) => canon.get(lower(n))).filter(Boolean)
  const bulk = (predicate) => descriptors
    .filter((d) => (spec.includeArchived || !d.archived) && (!spec.activeOnly || d.active) && predicate(d))
    .map((d) => d.repo)
  let names
  switch (spec.mode) {
    case 'repos': names = explicit(spec.repos); break
    case 'group': names = explicit(groups.find((g) => g.id === spec.group)?.repos); break
    case 'favorites': names = explicit(favorites); break
    case 'area': names = spec.area ? bulk((d) => d.area === spec.area) : []; break
    case 'maintainer': names = spec.maintainer ? bulk((d) => d.maintainers.some((m) => lower(m) === lower(spec.maintainer))) : []; break
    case 'mine': names = viewerLogin ? bulk((d) => d.maintainers.some((m) => lower(m) === lower(viewerLogin))) : []; break
    default: names = bulk(() => true)
  }
  const repos = [...new Set(names)].sort()
  return { repos, count: repos.length }
}

/** חיפוש בעברית ובאנגלית בשם המאגר, בשמו העברי ובתחום; שאילתה ריקה מחזירה הכול */
export function searchRepos(descriptors, q) {
  if (!String(q || '').trim()) return descriptors
  return descriptors.filter((d) => matches([d.repo, d.heName, d.area].filter(Boolean).join(' '), q))
}

/** סימון / ביטול סימון של מאגר אחד — עובר למצב "מאגרים" (כשהיה מצב אחר מתחילים מבחירה ריקה, לא מ"הכול") */
export function toggleRepo(spec, name) {
  const base = spec.mode === 'repos' ? spec.repos : []
  const has = base.some((n) => lower(n) === lower(name))
  const repos = has ? base.filter((n) => lower(n) !== lower(name)) : uniqueNames([...base, name], GROUP_LIMITS.repos)
  return { ...spec, mode: 'repos', repos }
}

/** בחר הכל (בדרך כלל: תוצאות החיפוש המוצגות) */
export function selectRepos(spec, names) {
  return { ...spec, mode: 'repos', repos: uniqueNames(names, GROUP_LIMITS.repos) }
}

export function clearRepos(spec) {
  return { ...spec, mode: 'repos', repos: [] }
}

/** סיכומי הצדדים לבורר — תחומים ומתחזקים משוערים, עם מספר המאגרים; מחושב רק מהמתארים (הנראים לצופה) */
export function scopeFacets(descriptors) {
  const areas = new Map()
  const maintainers = new Map()
  for (const d of descriptors) {
    if (d.area) areas.set(d.area, (areas.get(d.area) || 0) + 1)
    for (const m of d.maintainers) {
      const key = lower(m)
      const cur = maintainers.get(key) || { value: m, count: 0 }
      cur.count += 1
      maintainers.set(key, cur)
    }
  }
  const byCount = (a, b) => b.count - a.count || compareHe(a.value, b.value)
  return {
    areas: [...areas].map(([value, count]) => ({ value, count })).sort(byCount),
    maintainers: [...maintainers.values()].sort(byCount),
    total: descriptors.length,
  }
}

// ===== קבוצות אישיות (העדפה אישית של הצופה בלבד) =====

const defaultId = () => `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** קבוצות תקינות מקלט לא אמין (localStorage) */
export function sanitizeGroups(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  for (const g of raw) {
    if (!g || typeof g.id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(g.id) || typeof g.name !== 'string') continue
    const name = g.name.trim().slice(0, GROUP_LIMITS.nameLength)
    const repos = uniqueNames(g.repos, GROUP_LIMITS.repos)
    if (!name || !repos.length || out.some((x) => x.id === g.id)) continue
    out.push({ id: g.id, name, repos })
    if (out.length >= GROUP_LIMITS.groups) break
  }
  return out
}

/**
 * הוספה או עדכון (לפי id) של קבוצה אישית. החברים נחתכים מול מה שהצופה רשאי לראות: מאגר פרטי שאינו נראה לא נשמר.
 * @throws {Error} שם ריק, קבוצה בלי מאגרים נראים, או חריגה ממספר הקבוצות
 */
export function upsertGroup(groups, input, descriptors, { makeId = defaultId } = {}) {
  const name = String(input?.name ?? '').trim().slice(0, GROUP_LIMITS.nameLength)
  if (!name) throw new Error('group name required')
  const canon = canonicalIndex(descriptors)
  const repos = [...new Set(uniqueNames(input?.repos, GROUP_LIMITS.repos).map((n) => canon.get(lower(n))).filter(Boolean))]
  if (!repos.length) throw new Error('group repos required')
  const existing = input?.id ? groups.findIndex((g) => g.id === input.id) : -1
  if (existing >= 0) return groups.map((g, i) => (i === existing ? { id: g.id, name, repos } : g))
  if (groups.length >= GROUP_LIMITS.groups) throw new Error('group limit reached')
  return [...groups, { id: makeId(), name, repos }]
}

export function removeGroup(groups, id) {
  return groups.some((g) => g.id === id) ? groups.filter((g) => g.id !== id) : groups
}
