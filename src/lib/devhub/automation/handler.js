/**
 * שערי השרת של API האוטומציה (קח לטיפולי / שחרור / בקשות claim), לפי הסדר ובלי להסתמך על כפתור מוסתר:
 *  1. מתג (DEVELOPER_HUB_AUTOMATION_ENABLED + TAKE) — כבוי: 404.   2. CSRF (אותו אתר) — אחרת 403.
 *  3. session — אחרת 401.   4. קלט תקין — אחרת 400.   5. חשבון GitHub מקושר — אחרת 403 github_not_linked.
 *  6. הרשאה: לקיחה / ביטול / שחרור עצמי פתוחים לכל משתמש מחובר עם חשבון מקושר (מתנדב מקבל מסלול claim);
 *     אישור / דחייה דורשים תפקיד באתר (מפתח / מנהל) + הרשאת triage טרייה ב-GitHub — נבדק שוב ב-claims.js.
 *  7. dry-run (ברירת מחדל, או dryRun:true): מחזיר תוכנית בלי לכתוב.
 * הכתיבה ל-GitHub עוברת תמיד דרך deps.runAction = handleDevhubAction של #330, עם כל השערים שלו (מתג הפעולה, טוקן כתיבה, idempotency).
 */
import { hasAppReportsAccess } from '../../roles.js'
import { checkSameOrigin } from '../../corrections/http.js'
import { GITHUB_LOGIN_RE } from '../visibility.js'
import { isAutomationDryRun, isAutomationFeatureEnabled } from './flags.js'
import { cancelClaim, decideClaim, listPendingClaims, releaseTask, takeTask } from './claims.js'

const REPO_RE = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/
const LOGIN_RE = GITHUB_LOGIN_RE
const KEY_RE = /^[A-Za-z0-9_-]{8,100}$/
export const AUTOMATION_OPS = Object.freeze(['take', 'release', 'cancel-claim', 'decide-claim', 'pending-claims'])

const RATE_LIMITED_OPS = Object.freeze(['take', 'release', 'cancel-claim'])
const STATUS = {
  too_many_claims: 429, not_found: 404, moved: 409, closed: 409, closed_during: 409, not_free: 409, conflict: 409, not_pending: 409, claim_rejected: 409,
  forbidden: 403, permission_changed: 403, action_disabled: 403, verify_failed: 502, error: 502,
}
const fail = (status, error, message) => ({ status, body: { ok: false, error, message } })
const MESSAGES = {
  not_found: 'לא נמצא',
  csrf_rejected: 'הבקשה נדחתה: היא לא נשלחה מתוך האתר.',
  unauthorized: 'יש להתחבר.',
  github_not_linked: 'כדי לקחת משימה צריך חשבון GitHub מקושר לחשבון באתר.',
  not_configured: 'החיבור ל-GitHub לא הוגדר בשרת.',
}

/**
 * @param {{ request: Request, body: any }} req
 * @param {{ env?: object, getSession: Function, loadUser: Function, getIdentity: Function, github: any, store: any,
 *   runAction: (body: object) => Promise<{status:number, body:object}>, rateLimit?: (userId: string) => Promise<{ok:boolean, retryAfter?:number}>, logger?: any, now?: () => number }} deps
 */
export async function handleAutomationRequest({ request, body }, deps) {
  const env = deps.env || process.env
  if (!isAutomationFeatureEnabled('TAKE', env)) return fail(404, 'not_found', MESSAGES.not_found)
  const origin = checkSameOrigin(request, env)
  if (!origin.ok) return fail(403, 'csrf_rejected', MESSAGES.csrf_rejected)
  const session = await deps.getSession()
  if (!session?.user?.id) return fail(401, 'unauthorized', MESSAGES.unauthorized)

  const op = typeof body?.op === 'string' && AUTOMATION_OPS.includes(body.op) ? body.op : null
  const invalid = (message) => fail(400, 'invalid_input', message)
  if (!op) return invalid('פעולה לא מוכרת.')
  if (typeof body.repo !== 'string' || !REPO_RE.test(body.repo)) return invalid('מאגר לא תקין.')
  if (!Number.isInteger(body.number) || body.number < 1 || body.number > 2147483647) return invalid('מספר issue לא תקין.')
  if (body.clientKey != null && (typeof body.clientKey !== 'string' || !KEY_RE.test(body.clientKey))) return invalid('מפתח הבקשה אינו תקין.')
  if (body.assignee != null && (typeof body.assignee !== 'string' || !LOGIN_RE.test(body.assignee))) return invalid('שם משתמש לא תקין.')
  if (op === 'decide-claim') {
    if (typeof body.claimant !== 'string' || !LOGIN_RE.test(body.claimant)) return invalid('שם המבקש לא תקין.')
    if (!['approve', 'reject'].includes(body.decision)) return invalid('החלטה לא מוכרת (approve / reject).')
    if (body.kind != null && !['take', 'release'].includes(body.kind)) return invalid('סוג בקשה לא מוכר.')
    if (body.reason != null && (typeof body.reason !== 'string' || body.reason.length > 300)) return invalid('הסיבה ארוכה מדי.')
  }
  if (!deps.github) return fail(503, 'not_configured', MESSAGES.not_configured)
  // אותו מונה משותף של פעולות האתר: take / release / cancel-claim כותבים ל-store ול-GitHub ולכן מוגבלים בקצב למשתמש
  if (deps.rateLimit && RATE_LIMITED_OPS.includes(op)) {
    const rl = await deps.rateLimit(session.user.id)
    if (!rl.ok) return { status: 429, headers: { 'retry-after': String(rl.retryAfter) }, body: { ok: false, error: 'rate_limited', message: 'יותר מדי פעולות בזמן קצר. נסו שוב בעוד רגע.', retryAfter: rl.retryAfter } }
  }
  const identity = await deps.getIdentity(session.user)
  if (!identity?.login) return fail(403, 'github_not_linked', MESSAGES.github_not_linked)
  // The service token can read private repositories. Check visibility before claims expose their state.
  if (deps.canSeeRepo && !await deps.canSeeRepo(body.repo, identity)) return fail(403, 'forbidden', 'אין לכם הרשאה לפעולה הזו במאגר.')
  const user = await deps.loadUser(session.user)
  const actor = { login: identity.login, userId: String(session.user.id), siteRole: Boolean(user && hasAppReportsAccess(user)) }
  const dryRun = isAutomationDryRun(env) || body.dryRun === true
  const claimDeps = { github: deps.github, store: deps.store, runAction: deps.runAction, logger: deps.logger, now: deps.now }
  const common = { actor, repo: body.repo, number: body.number }

  let result
  try {
    if (op === 'take') result = await takeTask(claimDeps, { ...common, dryRun, clientKey: body.clientKey })
    else if (op === 'release') result = await releaseTask(claimDeps, { ...common, assignee: body.assignee ?? null, dryRun, clientKey: body.clientKey })
    else if (op === 'cancel-claim') result = await cancelClaim(claimDeps, { ...common, kind: body.kind === 'release' ? 'release' : 'take', dryRun })
    else if (op === 'decide-claim') result = await decideClaim(claimDeps, { ...common, claimant: body.claimant, decision: body.decision, kind: body.kind ?? 'take', dryRun, reason: body.reason ?? null, clientKey: body.clientKey })
    else {
      if (!actor.siteRole) return fail(403, 'forbidden', 'הרשימה פתוחה למפתחים ולמנהל כללי בלבד.')
      const state = await deps.github.loadIssueState(body.repo, body.number)
      if (!state) return fail(404, 'not_found', MESSAGES.not_found)
      result = { ok: true, outcome: 'pending-claims', message: 'בקשות ממתינות', claims: await listPendingClaims(claimDeps, { nodeId: state.issueId }) }
    }
  } catch {
    // לא מדליפים פרטי שגיאה (ייתכן שמכילים כתובות / טוקנים) — רק הודעה כללית
    return fail(502, 'error', 'הפעולה נכשלה. בדקו את המצב ב-GitHub לפני ניסיון חדש.')
  }
  return { status: result.ok ? 200 : STATUS[result.outcome] ?? 409, body: { ...result, dryRun } }
}
