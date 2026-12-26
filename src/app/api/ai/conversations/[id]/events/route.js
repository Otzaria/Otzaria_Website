// GET /api/ai/conversations/[id]/events?since=<ISO> → SSE — זרם הצופים בשיחה (וגיבוי לשולח).
// קורא מה-DB כל שנייה (עובד גם כשהריצה בתהליך אחר): `conversation` כשהשיחה השתנתה, `message` לכל הודעה
// שעודכנה אחרי הסמן (כולל טקסט חלקי של תשובה בכתיבה). נסגר אחרי 10 דקות — הדפדפן מתחבר מחדש עם since.
// הסמן וחלון החפיפה — lib/ai/eventsFeed.js. החוזה: docs/ai-chat/API.md.
import AiConversation from '@/models/AiConversation'
import AiMessage from '@/models/AiMessage'
import { aiError, isObjectId, requireAiAccess } from '@/lib/ai/access'
import { attachmentsMap, serializeConversation, serializeMessage } from '@/lib/ai/conversationService'
import { FEED_LIFETIME_MS, FEED_PAGE, FEED_POLL_MS, conversationKey, feedFilter, initialFeedCursor, takeFresh } from '@/lib/ai/eventsFeed'
import { createEventStream } from '@/lib/ai/runStream'
import { SSE_HEADERS } from '@/lib/ai/sse'
import { serverError, toObjectId } from '@/lib/ai/routeUtils'
import { recoverStaleRun } from '@/lib/ai/runLock'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request, { params }) {
  const auth = await requireAiAccess()
  if (!auth.ok) return auth.response
  const { id } = await params
  if (!isObjectId(id)) return aiError(404, 'השיחה לא נמצאה')
  const since = initialFeedCursor(new URL(request.url).searchParams.get('since'))
  if (!since.ok) return aiError(400, 'הפרמטר since אינו תאריך תקין')
  try {
    if (!(await AiConversation.exists({ _id: id }))) return aiError(404, 'השיחה לא נמצאה')
  } catch (err) {
    return serverError('events', err)
  }

  const stream = createEventStream({ signal: request.signal })
  const startedAt = Date.now()
  const sent = new Map()
  let cursor = since.value
  let lastConversationKey = null

  const poll = async () => {
    let conversation = await AiConversation.findById(id).lean()
    if (!conversation) return false
    if (await recoverStaleRun(id, conversation.activeRun)) conversation = await AiConversation.findById(id).lean()
    const serialized = serializeConversation(conversation)
    const key = conversationKey(serialized)
    if (key !== lastConversationKey) {
      lastConversationKey = key
      stream.send('conversation', { conversation: serialized })
    }
    const docs = await AiMessage.find({ conversationId: id, ...feedFilter(cursor, Date.now(), toObjectId) })
      .sort({ updatedAt: 1, _id: 1 })
      .limit(FEED_PAGE)
      .lean()
    const { fresh, cursor: next } = takeFresh(docs, sent, cursor)
    cursor = next
    if (fresh.length) {
      const atts = await attachmentsMap(fresh)
      for (const m of [...fresh].sort((a, b) => a.seq - b.seq)) stream.send('message', { message: serializeMessage(m, atts) })
    }
    return true
  }

  const loop = async () => {
    while (!stream.isClosed() && Date.now() - startedAt < FEED_LIFETIME_MS) {
      try {
        if (!(await poll())) break
      } catch (err) {
        // תקלה רגעית ב-DB — מנסים שוב בסבב הבא
        console.error('[ai] events poll failed:', err?.message || err)
      }
      await new Promise((resolve) => setTimeout(resolve, FEED_POLL_MS))
    }
    stream.close()
  }
  loop().catch((err) => {
    console.error('[ai] events loop crashed:', err?.message || err)
    stream.close()
  })
  return new Response(stream.stream, { headers: SSE_HEADERS })
}
