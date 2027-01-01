// POST /api/developers/automation/rules (מסך כללי ההקצאה האוטומטית): כבוי כברירת מחדל — 404 (DEVELOPER_HUB_AUTOMATION_ENABLED +
// DEVELOPER_HUB_AUTOMATION_RULES), ו-dry-run כברירת מחדל. כל השערים והסמכויות ב-src/lib/devhub/automation/rulesApi.js; ביצוע על
// מלאי קיים עובר דרך חבילת הפעולות של #330 (handleDevhubAction) עם כל השערים שלה. התשובה תלוית-משתמש: private, no-store.
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import connectDB from '@/lib/db'
import User from '@/models/User'
import catalog from '@/data/developers/catalog.json'
import routingQueues from '@/data/developers/routing-queues.json'
import { checkSameOrigin, readJson } from '@/lib/corrections/http'
import { resolveDevhubActionEnv } from '@/lib/devhub/actionCredentials'
import { getDevhubGithubConfig } from '@/lib/devhub/flags'
import { invalidateDevhubCache, getDevhubGithub } from '@/lib/devhub/github'
import { getViewerGithubIdentity } from '@/lib/devhub/identity'
import { isAutomationFeatureEnabled } from '@/lib/devhub/automation/flags'
import { loadQueueConfig } from '@/lib/devhub/automation/queueStore'
import { handleRulesRequest, resolveAssigneeInfo } from '@/lib/devhub/automation/rulesApi'
import { createMongoStore } from '@/lib/devhub/automation/store'
import { loadHubScreen } from '@/lib/devhub/hub/loader'
import { createRepoAccess } from '@/lib/devhub/visibility'
import { actionsWriteToken } from '@/lib/devhubActions/flags'
import { createActionsGithub } from '@/lib/devhubActions/github'
import { handleDevhubAction } from '@/lib/devhubActions/handler'
import { shouldInvalidateAfterAction } from '@/lib/devhubActions/invalidation'
import { createMongoIdempotencyStore } from '@/lib/devhubActions/idempotency'
import { createReportStore } from '@/lib/devhubActions/reportStore'
import { actionAudit, actionRateLimit, actionTransferPilot } from '@/lib/devhubActions/serverDeps'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'cache-control': 'private, no-store' }
const store = createMongoStore({ getCollection: async () => (await connectDB()).connection.collection('devhub_automation') })
const idempotency = createMongoIdempotencyStore({ getCollection: async () => (await connectDB()).connection.collection('devhub_action_requests') })
const reports = createReportStore({ connect: connectDB })

export async function POST(request) {
  const json = (body, status) => Response.json(body, { status, headers: NO_STORE })
  if (!isAutomationFeatureEnabled('RULES')) return json({ ok: false, error: 'not_found', message: 'לא נמצא' }, 404)
  if (!checkSameOrigin(request).ok) return json({ ok: false, error: 'csrf_rejected', message: 'הבקשה לא נשלחה מתוך האתר.' }, 403)
  let body
  try {
    body = await readJson(request, 32 * 1024)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ ok: false, error: 'invalid', message: 'נדרש אובייקט JSON.' }, 400)
  } catch (error) {
    return json({ ok: false, error: 'invalid', message: 'גוף הבקשה אינו תקין.' }, error.status === 413 ? 413 : 400)
  }
  try {
    const currentSession = await getServerSession(authOptions)
    const env = await resolveDevhubActionEnv(process.env, { allowBot: Boolean(currentSession?.user?.id) })
    const config = getDevhubGithubConfig(env)
    const readToken = config.token
    const actionsGithub = readToken ? createActionsGithub({ readToken, writeToken: actionsWriteToken(env) }) : null
    const session = async () => currentSession
    const sessionDeps = {
      env,
      getSession: session,
      loadUser: async (sessionUser) => {
        await connectDB()
        return User.findById(sessionUser.id).select('role roles').lean()
      },
      // ה-login נגזר מה-id המספרי היציב מול GitHub (GET /user/{id}), לא מהשם ששמור באתר ויכול להתיישן
      getIdentity: (sessionUser) => getViewerGithubIdentity(sessionUser, { github: getDevhubGithub(config) }),
    }
    const result = await handleRulesRequest({ request, body }, {
      ...sessionDeps,
      store,
      publicRepoNames: new Set(catalog.repos.filter((repo) => repo.kind !== 'מאגר בארכיון').map((repo) => repo.repo.toLowerCase())),
      github: actionsGithub,
      getQueueConfig: () => loadQueueConfig(store, routingQueues),
      runAction: async (actionBody) => {
        const actionResult = await handleDevhubAction({ request, body: actionBody }, { ...sessionDeps, github: actionsGithub, reports, idempotency, rateLimit: actionRateLimit, audit: actionAudit, transferPilot: actionTransferPilot })
        if (shouldInvalidateAfterAction(actionResult)) invalidateDevhubCache()
        return actionResult
      },
      // הפריטים נטענים עם הרשאות הצופה בלבד: התצוגה המקדימה והביצוע לא רואים מאגר שהוא לא רשאי לראות
      loadItems: async () => {
        const github = getDevhubGithub(config)
        const current = await session()
        const identity = await getViewerGithubIdentity(current?.user, { github })
        const access = createRepoAccess({ github, org: config.org, login: identity?.login ?? null })
        const data = await loadHubScreen({ github, access, org: config.org, catalogRepos: catalog.repos, kind: 'issues', searchParams: '' })
        return data.items
      },
      resolveAssignees: (rules) => resolveAssigneeInfo(rules, actionsGithub),
    })
    return json(result.body, result.status)
  } catch {
    console.error('[devhub-rules] request failed before completion')
    return json({ ok: false, error: 'server_error', message: 'הפעולה נכשלה. בדקו את המצב לפני ניסיון חדש.' }, 500)
  }
}
