// GET   /api/ai/conversations/[id] — שיחה, כל ההודעות וההסתעפויות ממנה.
// PATCH /api/ai/conversations/[id] — שינוי שם (titleSource: 'manual'). אין DELETE — בכוונה (אין מחיקה במערכת).
// החוזה: docs/ai-chat/API.md.
import AiConversation from '@/models/AiConversation'
import { aiError, aiJson, isObjectId, requireAiAccess } from '@/lib/ai/access'
import { attachmentsMap, loadMessages, serializeConversation, serializeMessage } from '@/lib/ai/conversationService'
import { parseTitle } from '@/lib/ai/requestBodies'
import { logAiAction } from '@/lib/ai/audit'
import { actor, readJsonBody, serverError } from '@/lib/ai/routeUtils'
import { recoverStaleRun } from '@/lib/ai/runLock'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const NOT_FOUND = 'השיחה לא נמצאה'

export async function GET(_request, { params }) {
  const auth = await requireAiAccess()
  if (!auth.ok) return auth.response
  const { id } = await params
  if (!isObjectId(id)) return aiError(404, NOT_FOUND)
  try {
    let conversation = await AiConversation.findById(id).lean()
    if (!conversation) return aiError(404, NOT_FOUND)
    if (await recoverStaleRun(id, conversation.activeRun)) conversation = await AiConversation.findById(id).lean()
    const [messages, forks] = await Promise.all([
      loadMessages(id),
      AiConversation.find({ 'forkedFrom.conversationId': id }).select('title createdByName createdAt forkedFrom.messageId').sort({ createdAt: 1 }).lean(),
    ])
    const atts = await attachmentsMap(messages)
    return aiJson({
      conversation: serializeConversation(conversation),
      messages: messages.map((m) => serializeMessage(m, atts)),
      forks: forks.map((f) => ({
        id: String(f._id),
        title: f.title,
        createdByName: f.createdByName,
        createdAt: f.createdAt,
        forkedFromMessageId: f.forkedFrom?.messageId ? String(f.forkedFrom.messageId) : null,
      })),
    })
  } catch (err) {
    return serverError('get conversation', err)
  }
}

export async function PATCH(request, { params }) {
  const auth = await requireAiAccess()
  if (!auth.ok) return auth.response
  const { id } = await params
  if (!isObjectId(id)) return aiError(404, NOT_FOUND)
  const body = await readJsonBody(request)
  if (!body.ok) return body.response
  const title = parseTitle(body.value?.title)
  if (!title.ok) return aiError(400, title.error)
  try {
    const before = await AiConversation.findOneAndUpdate(
      { _id: id },
      { $set: { title: title.value, titleSource: 'manual' } },
      { returnDocument: 'before', projection: { title: 1 } }
    ).lean()
    if (!before) return aiError(404, NOT_FOUND)
    const conversation = await AiConversation.findById(id).lean()
    await logAiAction(actor(auth.user), 'conversation.rename', { conversationId: id, details: { from: before.title, to: title.value } })
    return aiJson({ conversation: serializeConversation(conversation) })
  } catch (err) {
    return serverError('rename conversation', err)
  }
}
