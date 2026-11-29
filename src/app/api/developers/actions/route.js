// פעולות אזור המפתחים (POST /api/developers/actions) — כבוי כברירת מחדל (DEVELOPER_HUB_ACTIONS_ENABLED + מתג לכל
// פעולה), ו-dry-run כברירת מחדל. כל השערים (CSRF, session, תפקיד מה-DB, חשבון GitHub מקושר והרשאה במאגר, זיהוי
// שינוי, idempotency, יומן) — ב-src/lib/devhubActions/handler.js. התשובה תלוית-משתמש: private, no-store.
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import connectDB from '@/lib/db'
import User from '@/models/User'
import { getDevhubGithubConfig } from '@/lib/devhub/flags'
import { getViewerGithubIdentity } from '@/lib/devhub/identity'
import { actionsWriteToken } from '@/lib/devhubActions/flags'
import { createActionsGithub } from '@/lib/devhubActions/github'
import { createIdempotencyStore, handleDevhubAction } from '@/lib/devhubActions/handler'
import { createReportStore } from '@/lib/devhubActions/reportStore'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'cache-control': 'private, no-store' }
const idempotency = createIdempotencyStore()
const reports = createReportStore({ connect: connectDB })

export async function POST(request) {
  let body = null
  try {
    body = await request.json()
  } catch {
    body = null
  }
  const readToken = getDevhubGithubConfig().token
  const result = await handleDevhubAction({ request, body: body || {} }, {
    getSession: () => getServerSession(authOptions),
    loadUser: async (sessionUser) => {
      await connectDB()
      return User.findById(sessionUser.id).select('role roles').lean()
    },
    getIdentity: (sessionUser) => getViewerGithubIdentity(sessionUser),
    github: readToken ? createActionsGithub({ readToken, writeToken: actionsWriteToken() }) : null,
    reports,
    idempotency,
  })
  return Response.json(result.body, { status: result.status, headers: NO_STORE })
}
