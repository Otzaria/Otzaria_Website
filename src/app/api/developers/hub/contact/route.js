import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import connectDB from '@/lib/db'
import User from '@/models/User'
import { checkRateLimit } from '@/lib/rate-limit'
import { readJson } from '@/lib/corrections/http'
import { resolveDevhubActionEnv } from '@/lib/devhub/actionCredentials'
import { getDevhubGithubConfig } from '@/lib/devhub/flags'
import { getViewerGithubId } from '@/lib/devhub/identity'
import { invalidateDevhubCache } from '@/lib/devhub/github'
import { createActionsGithub } from '@/lib/devhubActions/github'
import { actionsWriteToken } from '@/lib/devhubActions/flags'
import { createMongoIdempotencyStore } from '@/lib/devhubActions/idempotency'
import { createReportStore } from '@/lib/devhubActions/reportStore'
import { actionRateLimit } from '@/lib/devhubActions/serverDeps'
import { contactReporter } from '@/lib/app-reports/service'
import { getAppReportsConfig } from '@/lib/app-reports/config'
import { sendAppReportContactEmail } from '@/lib/emailService'
import { handleReporterContact } from '@/lib/devhub/hub/contactRoute'

export const dynamic = 'force-dynamic'
const idempotency = createMongoIdempotencyStore({ getCollection: async () => (await connectDB()).connection.collection('devhub_action_requests') })
const reports = createReportStore({ connect: connectDB })
const json = (body, status) => Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } })
async function handle(request, input, send) {
  try {
    const currentSession = await getServerSession(authOptions)
    const env = await resolveDevhubActionEnv(process.env, { allowBot: Boolean(currentSession?.user?.id) })
    const readToken = getDevhubGithubConfig(env).token
    const result = await handleReporterContact({ request, input, send }, {
      env,
      getSession: async () => currentSession,
      loadUser: async (u) => { await connectDB(); return User.findById(u.id).select('role roles').lean() },
      getIdentity: getViewerGithubId,
      github: readToken ? createActionsGithub({ readToken, writeToken: actionsWriteToken(env) }) : null,
      reports, idempotency,
      rateLimit: async (userId, reportId) => (await actionRateLimit(userId)).ok && checkRateLimit(`report:${reportId}`, 'app-report-contact', 3, 'hour'),
      contact: (args) => contactReporter(args, { sendContactMail: sendAppReportContactEmail, config: getAppReportsConfig() }),
    })
    if (send && result.body.result === 'done') invalidateDevhubCache()
    return json(result.body, result.status)
  } catch {
    return json({ ok: false, error: 'server_error', message: 'לא ניתן לאמת את הפעולה. בדקו ביומן לפני ניסיון נוסף.' }, 500)
  }
}
export async function GET(request) {
  return handle(request, Object.fromEntries(new URL(request.url).searchParams), false)
}
export async function POST(request) {
  let input
  try { input = await readJson(request, 32 * 1024) } catch { return json({ ok: false, error: 'invalid_input' }, 400) }
  return handle(request, input, true)
}
