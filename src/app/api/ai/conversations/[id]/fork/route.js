// POST /api/ai/conversations/[id]/fork — הסתעפות: שיחה חדשה עם עותק ההודעות עד הודעה מסוימת.
// inclusive (ברירת מחדל true) — כולל ההודעה (מתשובה — עד סוף תור ה-AI); false — עד לפניה (עריכת הודעה).
// ההיגיון הטהור — lib/ai/fork.js. החוזה: docs/ai-chat/API.md.
import AiConversation from '@/models/AiConversation'
import AiMessage from '@/models/AiMessage'
import { aiError, aiJson, isObjectId, requireAiAccess } from '@/lib/ai/access'
import { loadMessages, serializeConversation } from '@/lib/ai/conversationService'
import { copyMessage, forkTitle, messagesToCopy } from '@/lib/ai/fork'
import { parseForkBody } from '@/lib/ai/requestBodies'
import { logAiAction } from '@/lib/ai/audit'
import { actor, readJsonBody, serverError } from '@/lib/ai/routeUtils'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request, { params }) {
  const auth = await requireAiAccess()
  if (!auth.ok) return auth.response
  const user = actor(auth.user)
  const { id } = await params
  if (!isObjectId(id)) return aiError(404, 'השיחה לא נמצאה')
  const raw = await readJsonBody(request)
  if (!raw.ok) return raw.response
  const parsed = parseForkBody(raw.value)
  if (!parsed.ok) return aiError(400, parsed.error)
  const { messageId, inclusive } = parsed.value

  try {
    const source = await AiConversation.findById(id).lean()
    if (!source) return aiError(404, 'השיחה לא נמצאה')
    const copies = messagesToCopy(await loadMessages(id), messageId, { inclusive })
    if (!copies) return aiError(404, 'ההודעה לא נמצאה בשיחה')

    // nextSeq נקבע מראש — גם אם ההעתקה תיכשל באמצע, הודעה חדשה לא תתנגש במספר סידורי של עותק
    const created = await AiConversation.create({
      title: forkTitle(source.title),
      titleSource: 'auto',
      createdBy: user.id,
      createdByName: user.name,
      forkedFrom: { conversationId: source._id, messageId, title: source.title },
      lastModel: source.lastModel || null,
      nextSeq: copies.length,
      lastMessageAt: new Date(),
    })
    if (copies.length) await AiMessage.insertMany(copies.map((m, i) => copyMessage(m, created._id, i)))
    // רק אחרי שההודעות הועתקו השיחה נספרת (ומופיעה ברשימה)
    const conversation = await AiConversation.findOneAndUpdate(
      { _id: created._id },
      { $set: { messageCount: copies.filter((m) => m.kind !== 'tool_results').length, lastMessageAt: new Date() } },
      { returnDocument: 'after' }
    ).lean()
    await AiConversation.updateOne({ _id: id }, { $inc: { forkCount: 1 } })
    await logAiAction(user, 'conversation.fork', {
      conversationId: created._id,
      details: { sourceConversationId: id, messageId, inclusive, copied: copies.length },
    })
    return aiJson({ conversation: serializeConversation(conversation) }, 201)
  } catch (err) {
    return serverError('fork conversation', err)
  }
}
