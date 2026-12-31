// GET /api/ai/conversations/[id]/export — השיחה כקובץ Markdown להורדה (conversationToMarkdown), conversation.export ביומן.
// החוזה: docs/ai-chat/API.md.
import AiConversation from '@/models/AiConversation'
import { aiError, isObjectId, requireAiAccess } from '@/lib/ai/access'
import { attachmentsMap, loadMessages, serializeMessage } from '@/lib/ai/conversationService'
import { conversationToMarkdown, safeFilename } from '@/lib/ai/prompts'
import { contentDisposition } from '@/lib/ai/fileHeaders'
import { logAiAction } from '@/lib/ai/audit'
import { actor, serverError } from '@/lib/ai/routeUtils'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(_request, { params }) {
  const auth = await requireAiAccess()
  if (!auth.ok) return auth.response
  const { id } = await params
  if (!isObjectId(id)) return aiError(404, 'השיחה לא נמצאה')
  try {
    const conversation = await AiConversation.findById(id).lean()
    if (!conversation) return aiError(404, 'השיחה לא נמצאה')
    const messages = await loadMessages(id)
    const atts = await attachmentsMap(messages)
    const markdown = conversationToMarkdown(
      conversation,
      messages.map((m) => {
        const s = serializeMessage(m, atts)
        return {
          kind: s.kind,
          userName: s.userName || undefined,
          text: s.text || '',
          model: s.model,
          createdAt: s.createdAt,
          status: s.status,
          attachmentNames: s.kind === 'user' ? s.attachments.map((a) => a.filename) : undefined,
          actions: s.kind === 'assistant' ? s.actions : undefined,
        }
      })
    )
    await logAiAction(actor(auth.user), 'conversation.export', { conversationId: id, details: { messages: messages.length } })
    return new Response(markdown, {
      status: 200,
      headers: {
        'content-type': 'text/markdown; charset=utf-8',
        'content-disposition': contentDisposition(`${safeFilename(conversation.title)}.md`),
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
    })
  } catch (err) {
    return serverError('export conversation', err)
  }
}
