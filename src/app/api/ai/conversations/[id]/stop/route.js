// POST /api/ai/conversations/[id]/stop — בקשת עצירה לריצה הפעילה בשיחה (כל משתמש מורשה רשאי).
// הריצה עצמה (lib/ai/agent.js) רואה את הבקשה ב-heartbeat הבא ונעצרת. החוזה: docs/ai-chat/API.md.
import AiConversation from '@/models/AiConversation'
import { aiError, aiJson, isObjectId, requireAiAccess } from '@/lib/ai/access'
import { requestStop } from '@/lib/ai/runLock'
import { serverError } from '@/lib/ai/routeUtils'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(_request, { params }) {
  const auth = await requireAiAccess()
  if (!auth.ok) return auth.response
  const { id } = await params
  if (!isObjectId(id)) return aiError(404, 'השיחה לא נמצאה')
  try {
    if (!(await AiConversation.exists({ _id: id }))) return aiError(404, 'השיחה לא נמצאה')
    return aiJson({ ok: await requestStop(id) })
  } catch (err) {
    return serverError('stop run', err)
  }
}
