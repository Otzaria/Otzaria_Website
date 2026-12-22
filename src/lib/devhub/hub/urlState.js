/**
 * מצב המסך בכתובת (§25: "לשמור סינונים ב-URL... למנוע חשיפה דרך כתובות משותפות"). טהור.
 *
 * מה נכנס לכתובת: בחירת מאגרים, מסננים, מיון וצפיפות. מה *לא*: עמודות, תצוגות שמורות, מזהי קבוצות אישיות, שם המשתמש של
 * הצופה, ושמות של מאגרים שאינם ציבוריים:
 *  - מאגר פרטי נחתך מהכתובת בעת הכתיבה (isPublicRepo). כך מי שמקבל קישור לא לומד על קיומו של מאגר פרטי;
 *    ואם כל הנבחרים פרטיים — הכתובת פשוט בלי בחירת מאגרים.
 *  - קבוצה אישית ומועדפים מורחבים למאגרים הציבוריים שבהם (resolvedRepos), ולא נשלח המזהה.
 *  - "@me" ו"המאגרים שלי" יחסיים לצופה שפותח את הקישור.
 * בפענוח הכל מנורמל (normalizeScope / normalizeFilters / normalizeSort), ושם מאגר שהצופה אינו מורשה אליו נזרק בשלב
 * resolveScope — באותה תוצאה כמו שם שלא קיים. מצב group / favorites אינו חוקי בכתובת.
 */
import { DEFAULT_FILTERS, normalizeFilters } from './filters.js'
import { normalizeScope } from './repoScope.js'
import { DEFAULT_SORT, normalizeSort } from './sorting.js'

const LIST_PARAMS = {
  assignees: 'assignee', owners: 'owner', labels: 'label', types: 'type', areas: 'area', priorities: 'priority',
  efforts: 'effort', versions: 'version', statuses: 'status', prStates: 'prstate', ciStates: 'ci', sources: 'source', waitingOn: 'waiting',
}
const DATE_PARAMS = {
  createdFrom: 'created_from', createdTo: 'created_to', updatedFrom: 'updated_from', updatedTo: 'updated_to', closedFrom: 'closed_from', closedTo: 'closed_to',
}
const URL_SCOPES = new Set(['repos', 'area', 'maintainer', 'mine'])
const DEFAULT_DENSITY = 'dense'

export function defaultHubState() {
  return { scope: normalizeScope({}), filters: normalizeFilters({}), sort: [...DEFAULT_SORT], density: DEFAULT_DENSITY }
}

const sameSort = (a, b) => a.length === b.length && a.every((s, i) => s.key === b[i].key && s.dir === b[i].dir)

/**
 * @param {{ scope: ReturnType<typeof normalizeScope>, filters: ReturnType<typeof normalizeFilters>, sort: {key:string, dir:string}[], density: string }} state
 * @param {{ isPublicRepo: (name: string) => boolean, resolvedRepos?: string[] }} ctx
 *   resolvedRepos — המאגרים שנבחרו בפועל (לקבוצה ולמועדפים)
 * @returns {string} מחרוזת שאילתה בלי '?'
 */
export function encodeHubState(state, { isPublicRepo, resolvedRepos = [] }) {
  const p = new URLSearchParams()
  const { scope, filters } = state
  if (scope.includeArchived) p.set('archived', '1')
  if (scope.activeOnly) p.set('active', '1')
  if (scope.mode === 'repos' || scope.mode === 'group' || scope.mode === 'favorites') {
    const source = scope.mode === 'repos' ? scope.repos : resolvedRepos
    const publicOnly = source.filter((n) => isPublicRepo(n))
    if (publicOnly.length) p.set('repos', publicOnly.join(','))
    else if (scope.mode === 'repos' && source.length === 0) p.set('scope', 'repos')
  } else if (scope.mode === 'mine') p.set('scope', 'mine')
  else if (scope.mode === 'area' && scope.area) { p.set('scope', 'area'); p.set('scope_area', scope.area) }
  else if (scope.mode === 'maintainer' && scope.maintainer) { p.set('scope', 'maintainer'); p.set('scope_maintainer', scope.maintainer) }

  if (filters.q) p.set('q', filters.q)
  if (filters.state !== DEFAULT_FILTERS.state) p.set('state', filters.state)
  for (const [key, name] of Object.entries(LIST_PARAMS)) for (const v of filters[key]) p.append(name, v)
  if (filters.noAssignee) p.set('noassignee', '1')
  if (filters.noPr) p.set('nopr', '1')
  if (filters.labelsMode === 'all') p.set('labels_all', '1')
  if (filters.blocked !== null) p.set('blocked', filters.blocked ? '1' : '0')
  for (const [key, name] of Object.entries(DATE_PARAMS)) if (filters[key]) p.set(name, filters[key])

  const sort = normalizeSort(state.sort)
  if (!sameSort(sort, DEFAULT_SORT)) p.set('sort', sort.map((s) => `${s.key}:${s.dir}`).join(','))
  if (state.density && state.density !== DEFAULT_DENSITY) p.set('density', state.density)
  return p.toString()
}

/** @param {string|URLSearchParams} input  מחרוזת שאילתה (עם או בלי '?') או URLSearchParams */
export function decodeHubState(input) {
  const p = input instanceof URLSearchParams ? input : new URLSearchParams(String(input || '').replace(/^\?/, ''))
  const scopeParam = p.get('scope')
  const reposParam = p.get('repos')
  let mode = 'all'
  if (scopeParam && URL_SCOPES.has(scopeParam)) mode = scopeParam
  if (reposParam !== null && mode === 'all') mode = 'repos'
  const scope = normalizeScope({
    mode,
    repos: reposParam ? reposParam.split(',') : [],
    area: p.get('scope_area'),
    maintainer: p.get('scope_maintainer'),
    activeOnly: p.get('active') === '1',
    includeArchived: p.get('archived') === '1',
  })

  const raw = { q: p.get('q') ?? '', state: p.get('state') ?? undefined, noAssignee: p.get('noassignee') === '1', noPr: p.get('nopr') === '1', labelsMode: p.get('labels_all') === '1' ? 'all' : 'any' }
  for (const [key, name] of Object.entries(LIST_PARAMS)) raw[key] = p.getAll(name)
  const blocked = p.get('blocked')
  raw.blocked = blocked === '1' ? true : blocked === '0' ? false : null
  for (const [key, name] of Object.entries(DATE_PARAMS)) raw[key] = p.get(name)

  const sortParam = p.get('sort')
  const sort = normalizeSort(sortParam ? sortParam.slice(0, 200).split(',').map((pair) => { const [key, dir] = pair.split(':'); return { key, dir } }) : null)
  const density = p.get('density')
  return { scope, filters: normalizeFilters(raw), sort, density: density === 'expanded' || density === 'dense' ? density : DEFAULT_DENSITY }
}
