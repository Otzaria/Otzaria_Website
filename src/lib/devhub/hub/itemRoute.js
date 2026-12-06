/**
 * הלוגיקה של GET /api/developers/hub/item (פרטי פריט לחלונית הפרטים), בלי תלות ב-Next ובלי רשת — התלויות מוזרקות כדי שאפשר
 * יהיה לבדוק אותה. סדר השערים:
 *  1. DEVELOPER_HUB כבוי → 404 (כמו כל האזור);  2. אין session → 401;  3. אין חיבור ל-GitHub בשרת → 503;
 *  4. קלט לא תקין → 400;  5. מאגר שהצופה לא רשאי לראות או פריט שלא קיים → אותו 404 בדיוק (לא מבדילים, כדי לא לחשוף קיום).
 * קריאה בלבד, התשובה אישית (private, no-store).
 */
import { describeGithubError, githubErrorInfo } from '../githubErrors.js'
import { fetchItemDetails, isValidDetailsRequest } from './details.js'

const HEADERS = { 'cache-control': 'private, no-store' }
const NOT_FOUND = { status: 404, body: { ok: false, error: 'not_found', message: 'לא נמצא' } }

/**
 * @param {{ searchParams: URLSearchParams }} request
 * @param {{ enabled: () => boolean, getContext: () => Promise<{ configured: boolean, session?: any, config?: any, github?: any, access?: any }>,
 *   fetchDetails?: typeof fetchItemDetails }} deps
 * @returns {Promise<{ status: number, body: object, headers: Record<string,string> }>}
 */
export async function handleHubItem({ searchParams }, { enabled, getContext, fetchDetails = fetchItemDetails }) {
  const out = (status, body) => ({ status, body, headers: HEADERS })
  if (!enabled()) return out(NOT_FOUND.status, NOT_FOUND.body)
  const ctx = await getContext()
  if (!ctx.session?.user?.id) return out(401, { ok: false, error: 'unauthorized', message: 'נדרשת התחברות.' })
  if (!ctx.configured) return out(503, { ok: false, error: 'not_configured', message: 'החיבור ל-GitHub לא הוגדר בשרת.' })
  const input = { kind: searchParams.get('kind'), repo: searchParams.get('repo'), number: searchParams.get('number') }
  if (!isValidDetailsRequest(input)) return out(400, { ok: false, error: 'invalid_input', message: 'בקשה לא תקינה.' })
  try {
    const details = await fetchDetails({ github: ctx.github, access: ctx.access, org: ctx.config.org, ...input, number: Number(input.number) })
    if (!details) return out(NOT_FOUND.status, NOT_FOUND.body)
    return out(200, { ok: true, details })
  } catch (error) {
    const info = githubErrorInfo(error)
    console.error('[devhub-hub] item details failed:', info.kind)
    return out(info.kind === 'rate-limit' ? 429 : 502, { ok: false, error: 'github_error', message: describeGithubError(info).description })
  }
}
