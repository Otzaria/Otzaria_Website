/**
 * טעינת מסך כל ה-issues / כל ה-PR בשרת: ההרשאה לפני הכול, ואז טעינה מלאה לפי מאגר (fetch.js). מקבל את הלקוח ואת בודק
 * ההרשאה (visibility.js) כתלויות, ולכן נבדק בלי רשת ובלי session.
 *
 * סדר הפעולות (הסדר הוא ההגנה):
 *  1. רשימת מאגרי הארגון החיה → מי מהם הצופה רשאי לראות (access.canSee).
 *  2. מתארי המאגרים נבנים *רק* מהנראים; כל השאר (בורר, ספירות, תשובה) נגזר מהם.
 *  3. נטענים רק מאגרים נראים, שאינם fork, ושאינם ארכיוניים (אלא אם archived=1).
 * מה שמגיע ללקוח: מתארים, פריטים, דגל partial עם סיבות — ושום דבר על מאגר שהצופה לא רואה.
 *
 * רק state ו-archived מחייבים טעינה מחדש מהשרת; שאר המסננים, המיון והבחירה רצים בצד הלקוח על הפריטים שנטענו.
 */
import { orgRepoIndex } from '../visibility.js'
import { fetchHubItems } from './fetch.js'
import { buildRepoDescriptors } from './repoScope.js'
import { decodeHubState } from './urlState.js'

const VALID_STATES = { issues: ['open', 'closed', 'all'], prs: ['open', 'merged', 'closed', 'all'] }

/** searchParams של Next (אובייקט עם ערך או מערך) → URLSearchParams, כולל פרמטרים חוזרים */
export function toSearchParams(raw) {
  const p = new URLSearchParams()
  for (const [key, value] of Object.entries(raw || {})) for (const v of Array.isArray(value) ? value : [value]) p.append(key, v ?? '')
  return p
}

/** מצב השרת ומצב המסך ההתחלתי מהכתובת */
export function parseServerParams(kind, searchParams) {
  const decoded = decodeHubState(searchParams)
  const valid = VALID_STATES[kind] || VALID_STATES.issues
  const state = valid.includes(decoded.filters.state) ? decoded.filters.state : 'open'
  return { state, includeArchived: decoded.scope.includeArchived, initialState: { ...decoded, filters: { ...decoded.filters, state } } }
}

/**
 * @param {{ github: object, access: { canSee: (repo: string) => Promise<boolean> }, org: string, catalogRepos: object[],
 *   kind: 'issues'|'prs', searchParams: string|URLSearchParams, now?: number }} opts
 */
export async function loadHubScreen({ github, access, org, catalogRepos, kind, searchParams, now = Date.now() }) {
  const { state, includeArchived, initialState } = parseServerParams(kind, searchParams)
  const orgIndex = await orgRepoIndex(github, org)
  const entries = [...orgIndex.values()]
  const allowed = await Promise.all(entries.map((e) => access.canSee(e.name)))
  const visible = new Set(entries.filter((_, i) => allowed[i]).map((e) => e.name.toLowerCase()))
  const descriptors = buildRepoDescriptors({ orgIndex, canSee: (name) => visible.has(String(name).toLowerCase()), catalogRepos })
  const toLoad = descriptors.filter((d) => !d.fork && (includeArchived || !d.archived)).map((d) => d.repo)
  const data = await fetchHubItems({ github, org, repos: toLoad, descriptors, kind, state, now })
  return { kind, serverState: { state, includeArchived }, initialState, descriptors, ...data }
}
