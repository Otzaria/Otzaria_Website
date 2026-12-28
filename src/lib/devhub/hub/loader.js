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
import { createLimiter } from '../concurrency.js'
import { FETCH_DEFAULTS, STAGE_DEFAULTS, fetchCiStates, fetchHubItems } from './fetch.js'
import { REPO_NAME_RE, buildRepoDescriptors } from './repoScope.js'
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

/** מה הצופה רשאי לראות (מתארים) ואילו מאגרים נטענים (נראים, לא fork, ולא ארכיוניים אלא אם includeArchived) — ההרשאה לפני הכול */
async function resolveVisibility({ github, access, org, catalogRepos, includeArchived }) {
  const orgIndex = await orgRepoIndex(github, org)
  const entries = [...orgIndex.values()]
  const allowed = await Promise.all(entries.map((e) => access.canSee(e.name)))
  const visible = new Set(entries.filter((_, i) => allowed[i]).map((e) => e.name.toLowerCase()))
  const descriptors = buildRepoDescriptors({ orgIndex, canSee: (name) => visible.has(String(name).toLowerCase()), catalogRepos })
  const toLoad = descriptors.filter((d) => !d.fork && (includeArchived || !d.archived)).map((d) => d.repo)
  return { descriptors, toLoad }
}

/**
 * @param {{ github: object, access: { canSee: (repo: string) => Promise<boolean> }, org: string, catalogRepos: object[],
 *   kind: 'issues'|'prs', searchParams: string|URLSearchParams, now?: number, progressive?: boolean }} opts
 *   progressive — טעינה מדורגת (STAGE_DEFAULTS.first): תוכן ראשוני מהיר + continuation שהלקוח ממשיך דרך loadHubMore.
 */
export async function loadHubScreen({ github, access, org, catalogRepos, kind, searchParams, now = Date.now(), progressive = false }) {
  const { state, includeArchived, initialState } = parseServerParams(kind, searchParams)
  const { descriptors, toLoad } = await resolveVisibility({ github, access, org, catalogRepos, includeArchived })
  const data = await fetchHubItems({ github, org, repos: toLoad, descriptors, kind, state, now, stage: progressive ? STAGE_DEFAULTS.first : null })
  return { kind, serverState: { state, includeArchived }, initialState, descriptors, ...data }
}

const CURSOR_RE = /^[A-Za-z0-9+/=_.-]{1,300}$/
export const MAX_CONTINUATION = 100

/**
 * קלט ה-continuation מהלקוח (לא סומכים עליו): רשימה חתומה בגבולות, שם מאגר תקין, סמן בתווים מותרים בלבד, ומספר עמודים סביר.
 * @returns {{repo:string, cursor:string, pages:number}[]|null} null = קלט לא תקין
 */
export function sanitizeContinuation(raw) {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_CONTINUATION) return null
  const out = []
  for (const e of raw) {
    if (!e || typeof e.repo !== 'string' || !REPO_NAME_RE.test(e.repo) || typeof e.cursor !== 'string' || !CURSOR_RE.test(e.cursor)) return null
    if (!Number.isInteger(e.pages) || e.pages < 1 || e.pages > 100) return null
    out.push({ repo: e.repo, cursor: e.cursor, pages: e.pages })
  }
  return out
}

/** שמות מאגרים לבקשת מצב CI (ciRepos): רשימה חסומה של שמות תקינים, או null */
export function sanitizeCiRepos(raw) {
  if (raw == null) return []
  if (!Array.isArray(raw) || raw.length > MAX_CONTINUATION) return null
  return raw.every((r) => typeof r === 'string' && REPO_NAME_RE.test(r)) ? [...new Set(raw)] : null
}

/**
 * שלב ההמשך של הטעינה המדורגת. ההרשאה נבדקת מחדש בכל בקשה (לא סומכים על מה שהלקוח מבקש): מאגר שאינו ברשימת הנטענים
 * של הצופה (לא קיים, פרטי בלי הרשאה, fork, ארכיוני) לא נקרא, ומוחזר כ-ok:false — באותה תוצאה בדיוק כמו מאגר שלא קיים.
 * ciRepos — מאגרים שמצב ה-CI של ה-PR שלהם מבוקש (נטען במקביל להמשך); מאגר שאינו נטען לצופה מדולג בשקט.
 * @param {{ github: object, access: object, org: string, catalogRepos: object[], kind: 'issues'|'prs', searchParams: string|URLSearchParams,
 *   continuation?: {repo:string, cursor:string, pages:number}[], ciRepos?: string[], loaded?: number, now?: number }} opts
 */
export async function loadHubMore({ github, access, org, catalogRepos, kind, searchParams, continuation = [], ciRepos = [], loaded = 0, now = Date.now() }) {
  const { state, includeArchived } = parseServerParams(kind, searchParams)
  const { descriptors, toLoad } = await resolveVisibility({ github, access, org, catalogRepos, includeArchived })
  const canonical = new Map(toLoad.map((r) => [r.toLowerCase(), r]))
  const resume = []
  const denied = []
  for (const e of continuation) {
    const repo = canonical.get(e.repo.toLowerCase())
    if (repo) resume.push({ ...e, repo })
    else denied.push({ repo: e.repo, ok: false, count: 0, truncated: false, failKind: 'error' })
  }
  const ciList = kind === 'issues' ? [...new Set(ciRepos.map((r) => canonical.get(r.toLowerCase())).filter(Boolean))] : []
  const empty = { items: [], total: 0, partial: false, incomplete: false, reasons: [], fetchedAt: new Date(now).toISOString(), repos: [], continuation: null, totals: {}, ciRepos: [], ciDegraded: false, capped: false }
  const limiter = createLimiter(FETCH_DEFAULTS.concurrency)
  const [data, ci] = await Promise.all([
    resume.length ? fetchHubItems({ github, org, repos: toLoad, descriptors, kind, state, now, resume, stage: STAGE_DEFAULTS.more, loaded, limiter }) : empty,
    ciList.length ? fetchCiStates({ github, org, repos: ciList, descriptors, now, limiter }) : null,
  ])
  return { kind, serverState: { state, includeArchived }, ...data, repos: [...data.repos, ...denied], ci: ci ? { ...ci, repos: ciList } : null }
}
