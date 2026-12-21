// פעולות אזור המפתחים (POST /api/developers/actions) — כבוי כברירת מחדל (DEVELOPER_HUB_ACTIONS_ENABLED + מתג לכל
// פעולה), ו-dry-run כברירת מחדל. כל השערים (CSRF, session, תפקיד מה-DB, חשבון GitHub מקושר והרשאה במאגר, זיהוי
// שינוי, idempotency, יומן) — ב-src/lib/devhubActions/handler.js. התשובה תלוית-משתמש: private, no-store.
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import connectDB from '@/lib/db'
import User from '@/models/User'
import { checkSameOrigin, readJson } from '@/lib/corrections/http'
import { getAutomationStore } from '@/lib/devhub/automation/serverStore'
import { getDevhubGithubConfig } from '@/lib/devhub/flags'
import { invalidateDevhubCache } from '@/lib/devhub/github'
import { getViewerGithubId } from '@/lib/devhub/identity'
import { loadPilotEvidence } from '@/lib/devhub/transfer/pilotEvidence'
import { actionsWriteToken, isActionsEnabled } from '@/lib/devhubActions/flags'
import { createActionsGithub } from '@/lib/devhubActions/github'
import { handleDevhubAction } from '@/lib/devhubActions/handler'
import { shouldInvalidateAfterAction } from '@/lib/devhubActions/invalidation'
import { createReportStore } from '@/lib/devhubActions/reportStore'
import { createMongoIdempotencyStore } from '@/lib/devhubActions/idempotency'
import { createMongoActionRateLimiter } from '@/lib/devhubActions/rateLimit'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'cache-control': 'private, no-store' }
const idempotency = createMongoIdempotencyStore({ getCollection: async () => (await connectDB()).connection.collection('devhub_action_requests') })
const mongoCollection = (name) => async () => (await connectDB()).connection.collection(name)
const rateLimit = createMongoActionRateLimiter({ getCollection: mongoCollection('devhub_action_rate') })
const audit = { write: async (entry) => (await mongoCollection('devhub_action_audit')()).insertOne({ ...entry, at: new Date(entry.at) }) }
const reports = createReportStore({ connect: connectDB })

export async function POST(request) {
  const json = (body, status) => Response.json(body, { status, headers: NO_STORE })
  if (!isActionsEnabled()) return json({ ok: false, error: 'not_found', message: 'לא נמצא' }, 404)
  if (!checkSameOrigin(request).ok) return json({ ok: false, error: 'csrf_rejected', message: 'הבקשה לא נשלחה מתוך האתר.' }, 403)
  let body
  try {
    body = await readJson(request, 16 * 1024)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ ok: false, error: 'invalid_input', message: 'נדרש אובייקט JSON.' }, 400)
  } catch (error) {
    return json({ ok: false, error: 'invalid_input', message: 'גוף הבקשה אינו תקין.' }, error.status === 413 ? 413 : 400)
  }
  try {
    const readToken = getDevhubGithubConfig().token
    const result = await handleDevhubAction({ request, body: body || {} }, {
      getSession: () => getServerSession(authOptions),
      loadUser: async (sessionUser) => {
        await connectDB()
        return User.findById(sessionUser.id).select('role roles').lean()
      },
      getIdentity: (sessionUser) => getViewerGithubId(sessionUser),
      github: readToken ? createActionsGithub({ readToken, writeToken: actionsWriteToken() }) : null,
      reports,
      // ראיית הפיילוט להעברת דיווח אמיתי נקראת ממסד האתר, לא מדגל סביבה (ראו transfer/pilotEvidence.js)
      transferPilot: { load: () => loadPilotEvidence({ store: getAutomationStore() }) },
      idempotency,
      rateLimit,
      audit,
    })
    // כתיבה אמיתית שהצליחה: מבטלים את מטמון הקריאה המשותף, כדי שהרשימות לא יציגו את המצב הישן עד פקיעת ה-TTL
    if (shouldInvalidateAfterAction(result)) invalidateDevhubCache()
    return Response.json(result.body, { status: result.status, headers: { ...NO_STORE, ...(result.headers || {}) } })
  } catch {
    console.error('[devhub-action] request failed before completion')
    return json({ ok: false, error: 'server_error', message: 'הפעולה נכשלה. בדקו את המצב לפני ניסיון חדש.' }, 500)
  }
}
