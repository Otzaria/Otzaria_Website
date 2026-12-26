// העדפות אישיות של מרכז העבודה בחשבון: GET/PUT /api/developers/hub/prefs. כל הלוגיקה והשערים ב-src/lib/devhub/hub/prefsRoute.js;
// כאן רק חיבור ל-session, ל-Mongo (אותו store של האוטומציה) ולהגבלת הקצב. התשובה אישית (private, no-store).
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import connectDB from '@/lib/db'
import { readJson } from '@/lib/corrections/http'
import { getAutomationStore } from '@/lib/devhub/automation/serverStore'
import { handleHubPrefs } from '@/lib/devhub/hub/prefsRoute'
import { createMongoActionRateLimiter } from '@/lib/devhubActions/rateLimit'

export const dynamic = 'force-dynamic'

const MAX_BODY = 64 * 1024
const rateLimit = createMongoActionRateLimiter({ getCollection: async () => (await connectDB()).connection.collection('devhub_prefs_rate'), limit: 60 })

async function run(request, body) {
  const { status, body: payload, headers } = await handleHubPrefs({ request, body }, { getSession: () => getServerSession(authOptions), store: getAutomationStore(), rateLimit })
  return Response.json(payload, { status, headers })
}

export const GET = (request) => run(request, null)

export async function PUT(request) {
  let body = null
  try { body = await readJson(request, MAX_BODY) } catch (error) {
    return Response.json({ ok: false, error: 'invalid_input', message: 'גוף הבקשה אינו תקין.' }, { status: error.status === 413 ? 413 : 400, headers: { 'cache-control': 'private, no-store' } })
  }
  return run(request, body)
}
