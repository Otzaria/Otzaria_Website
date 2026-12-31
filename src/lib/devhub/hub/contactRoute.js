// Contact an actual app reporter, not a GitHub user's guessed email. Recheck role,
// current GitHub permission and stable issue identity on both discovery and send.
import { hasAppReportsAccess } from '../../roles.js'
import { checkSameOrigin } from '../../corrections/http.js'
import { permissionAtLeast } from '../../devhubActions/definitions.js'
import { actionsWriteToken, isActionEnabled, isDryRunForced } from '../../devhubActions/flags.js'
import { productionDefault } from '../flags.js'

const fail = (status, error, message) => ({ status, body: { ok: false, error, message } })
const ok = (body) => ({ status: 200, body: { ok: true, ...body } })
const text = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.trim().length <= max
const missing = () => fail(404, 'not_found', 'לא נמצא דיווח מתאים.')
export function contactEnabled(env = process.env) {
  return isActionEnabled('add-comment', env) && productionDefault(env.DEVELOPER_HUB_REPORT_CONTACT_ENABLED, env)
}
export async function handleReporterContact({ request, input, send }, deps) {
  const env = deps.env || process.env
  if (!contactEnabled(env)) return missing()
  if (send && !checkSameOrigin(request, env).ok) return fail(403, 'csrf_rejected', 'הבקשה לא נשלחה מתוך האתר.')
  const session = await deps.getSession()
  if (!session?.user?.id) return fail(401, 'unauthorized', 'יש להתחבר.')
  if (!hasAppReportsAccess(await deps.loadUser(session.user))) return missing()
  const repo = input?.repo
  const number = Number(input?.number)
  const nodeId = input?.nodeId
  if (typeof repo !== 'string' || !/^[A-Za-z0-9._-]{1,100}$/.test(repo) ||
      !Number.isSafeInteger(number) || number < 1 || !text(nodeId, 200)) return fail(400, 'invalid_input', 'פרטי משימה לא תקינים.')
  if (send && (!text(input.reportId, 100) || !text(input.subject, 200) || !text(input.message, 5000) ||
      typeof input.idempotencyKey !== 'string' || !/^[A-Za-z0-9_-]{8,100}$/.test(input.idempotencyKey))) return fail(400, 'invalid_input', 'יש למלא נושא והודעה.')
  const identity = await deps.getIdentity(session.user)
  if (!Number.isSafeInteger(identity?.id) || identity.id <= 0 || !deps.github) return missing()
  const login = await deps.github.loginForId(identity.id)
  if (!login || !permissionAtLeast(await deps.github.permission(repo, login), 'triage')) return missing()
  const issue = await deps.github.loadIssueState(repo, number)
  if (!issue || issue.archived || issue.locked || issue.issueId !== nodeId || issue.number !== number ||
      issue.repoOwner?.toLowerCase() !== 'otzaria' || issue.repo?.toLowerCase() !== repo.toLowerCase()) return missing()
  const location = { repo: `Otzaria/${issue.repo}`, number, nodeId }
  const reports = await deps.reports.contactOptions(location)
  if (!send) return ok({ reports })
  if (!reports.some((r) => r.reportId === input.reportId)) return missing()
  if (isDryRunForced(env) || !actionsWriteToken(env)) return fail(409, 'dry_run', 'מצב תוכנית בלבד; לא נשלח מייל.')
  const key = `reporter-contact:${session.user.id}:${input.idempotencyKey}`
  const fingerprint = JSON.stringify({ location, reportId: input.reportId, subject: input.subject.trim(), message: input.message.trim(), actor: identity.id })
  return deps.idempotency.run(key, fingerprint, async () => {
    if (!(await deps.rateLimit(session.user.id, input.reportId))) return fail(429, 'rate_limit', 'מגבלת שליחה; נסו מאוחר יותר.')
    // A failed/ambiguous delivery must not be automatically retried.
    try {
      const result = await deps.contact({ reportId: input.reportId, subject: input.subject, message: input.message,
        expectedLocation: location, user: { id: session.user.id, name: login } })
      if (result.status === 200 && result.body?.success) return ok({ result: 'done' })
      if (result.status === 404 || result.status === 422) return fail(result.status, 'contact_rejected', 'לא ניתן לשלוח לדיווח זה.')
    } catch { /* delivery may already have happened */ }
    return { status: 502, body: { ok: false, error: 'execution_unknown', uncertain: true, message: 'לא ניתן לאמת את השליחה. בדקו ביומן הדיווח לפני ניסיון נוסף.' } }
  })
}
