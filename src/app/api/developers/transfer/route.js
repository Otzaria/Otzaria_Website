// POST /api/developers/transfer (תצוגה מקדימה ואימות להעברה, שכפול, פיצול) — כבוי כברירת מחדל: 404 (DEVELOPER_HUB_TRANSFER_ENABLED +
// DEVELOPER_HUB_ENABLED), מתג לכל כלי (שכפול / פיצול), ו-dry-run כברירת מחדל. כל השערים (CSRF, session, תפקיד מה-DB, חשבון GitHub מקושר
// והרשאה במאגרים, זיהוי שינוי, כתיבה רק במאגרי בדיקה מיועדים, יומן) — ב-src/lib/devhub/transfer/handler.js. ההעברה עצמה נשארת
// פעולת approve-transfer ב-/api/developers/actions, עם השער הקשיח. התשובה תלוית-משתמש: private, no-store.
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import connectDB from '@/lib/db'
import User from '@/models/User'
import { checkSameOrigin, readJson } from '@/lib/corrections/http'
import { getAutomationStore } from '@/lib/devhub/automation/serverStore'
import { resolveDevhubActionEnv } from '@/lib/devhub/actionCredentials'
import { getDevhubGithubConfig } from '@/lib/devhub/flags'
import { getDevhubGithub } from '@/lib/devhub/github'
import { getViewerGithubIdentity } from '@/lib/devhub/identity'
import { isTransferEnabled } from '@/lib/devhub/transfer/flags'
import { createTransferGithub } from '@/lib/devhub/transfer/github'
import { handleTransferOperation } from '@/lib/devhub/transfer/handler'
import { actionsWriteToken } from '@/lib/devhubActions/flags'
import { actionRateLimit } from '@/lib/devhubActions/serverDeps'
import { createReportStore } from '@/lib/devhubActions/reportStore'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'cache-control': 'private, no-store' }
const reports = createReportStore({ connect: connectDB })

export async function POST(request) {
  const json = (body, status) => Response.json(body, { status, headers: NO_STORE })
  if (!isTransferEnabled()) return json({ ok: false, error: 'not_found', message: 'לא נמצא' }, 404)
  if (!checkSameOrigin(request).ok) return json({ ok: false, error: 'csrf_rejected', message: 'הבקשה לא נשלחה מתוך האתר.' }, 403)
  let body
  try {
    body = await readJson(request, 32 * 1024)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ ok: false, error: 'invalid_input', message: 'נדרש אובייקט JSON.' }, 400)
  } catch (error) {
    return json({ ok: false, error: 'invalid_input', message: 'גוף הבקשה אינו תקין.' }, error.status === 413 ? 413 : 400)
  }
  try {
    const currentSession = await getServerSession(authOptions)
    const env = await resolveDevhubActionEnv(process.env, { allowBot: Boolean(currentSession?.user?.id) })
    const config = getDevhubGithubConfig(env)
    const result = await handleTransferOperation({ request, body }, {
      env,
      getSession: async () => currentSession,
      loadUser: async (sessionUser) => {
        await connectDB()
        return User.findById(sessionUser.id).select('role roles').lean()
      },
      getIdentity: (sessionUser) => getViewerGithubIdentity(sessionUser, { github: getDevhubGithub(config) }),
      github: config.token ? createTransferGithub({ readToken: config.token, writeToken: actionsWriteToken(env) }) : null,
      store: getAutomationStore(),
      reports,
      rateLimit: actionRateLimit,
    })
    return Response.json(result.body, { status: result.status, headers: { ...NO_STORE, ...result.headers } })
  } catch {
    console.error('[devhub-transfer] request failed before completion')
    return json({ ok: false, error: 'server_error', message: 'הפעולה נכשלה. בדקו את המצב לפני ניסיון חדש.' }, 500)
  }
}
