/**
 * הלוגיקה של POST /api/developers/hub/more — שלבי ההמשך של הטעינה המדורגת ומצב ה-CI (loader.loadHubMore), בלי תלות ב-Next
 * ובלי רשת (התלויות מוזרקות). סדר השערים: 1. DEVELOPER_HUB כבוי → 404; 2. מקור לא מהאתר (CSRF) → 403; 3. אין session → 401;
 * 4. אין חיבור ל-GitHub בשרת → 503; 5. קלט לא תקין → 400. ההרשאה למאגרים נבדקת מחדש בתוך loadHubMore (מאגר שהצופה לא רשאי
 * לראות לא נקרא). POST כי הסמנים יכולים להיות ארוכים, אך הפעולה קריאה בלבד; התשובה אישית (private, no-store).
 */
import { describeGithubError, githubErrorInfo } from '../githubErrors.js'
import { sanitizeCiRepos, sanitizeContinuation } from './loader.js'

const HEADERS = { 'cache-control': 'private, no-store' }
const VALID_STATES = { issues: ['open', 'closed', 'all'], prs: ['open', 'merged', 'closed', 'all'] }
const MAX_LOADED = 100_000

const out = (status, body) => ({ status, body, headers: HEADERS })
const invalid = () => out(400, { ok: false, error: 'invalid_input', message: 'בקשה לא תקינה.' })

/**
 * @param {{ body: any, originOk: boolean }} request
 * @param {{ enabled: () => boolean, getContext: () => Promise<{ configured: boolean, session?: any, config?: any, github?: any, access?: any }>,
 *   loadMore: Function, catalogRepos?: object[] }} deps
 */
export async function handleHubMore({ body, originOk }, { enabled, getContext, loadMore, catalogRepos = [] }) {
  if (!enabled()) return out(404, { ok: false, error: 'not_found', message: 'לא נמצא' })
  if (!originOk) return out(403, { ok: false, error: 'csrf_rejected', message: 'הבקשה לא נשלחה מתוך האתר.' })
  const ctx = await getContext()
  if (!ctx.session?.user?.id) return out(401, { ok: false, error: 'unauthorized', message: 'נדרשת התחברות.' })
  if (!ctx.configured) return out(503, { ok: false, error: 'not_configured', message: 'החיבור ל-GitHub לא הוגדר בשרת.' })

  if (!body || typeof body !== 'object' || Array.isArray(body)) return invalid()
  const { kind, state, includeArchived = false, loaded = 0 } = body
  if (kind !== 'issues' && kind !== 'prs') return invalid()
  if (!VALID_STATES[kind].includes(state)) return invalid()
  if (typeof includeArchived !== 'boolean') return invalid()
  if (!Number.isInteger(loaded) || loaded < 0 || loaded > MAX_LOADED) return invalid()
  const continuation = body.continuation == null ? [] : sanitizeContinuation(body.continuation)
  const ciRepos = sanitizeCiRepos(body.ciRepos)
  if (continuation === null || ciRepos === null || (!continuation.length && !ciRepos.length)) return invalid()

  const searchParams = new URLSearchParams({ state })
  if (includeArchived) searchParams.set('archived', '1')
  try {
    const data = await loadMore({ github: ctx.github, access: ctx.access, org: ctx.config.org, catalogRepos, kind, searchParams, continuation, ciRepos, loaded })
    return out(200, { ok: true, data })
  } catch (error) {
    const info = githubErrorInfo(error)
    console.error('[devhub-hub] more failed:', info.kind)
    return out(info.kind === 'rate-limit' ? 429 : 502, { ok: false, error: 'github_error', message: describeGithubError(info).description })
  }
}
