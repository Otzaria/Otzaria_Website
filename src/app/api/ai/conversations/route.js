// GET  /api/ai/conversations?q=&cursor= — רשימת השיחות (משותפות לכל המורשים), 40 בעמוד, עם חיפוש.
// POST /api/ai/conversations — שיחה ריקה חדשה. החוזה: docs/ai-chat/API.md.
import AiConversation from '@/models/AiConversation'
import AiMessage from '@/models/AiMessage'
import { aiError, aiJson, requireAiAccess } from '@/lib/ai/access'
import { serializeConversation } from '@/lib/ai/conversationService'
import { CONTENT_MATCH_LIMIT, contentMatchPipeline, searchRegexSource, snippetAround } from '@/lib/ai/conversationList'
import { decodeListCursor, encodeListCursor, afterCursorFilter } from '@/lib/ai/conversationCursor'
import { normalizeQuery, parseCreateBody } from '@/lib/ai/requestBodies'
import { logAiAction } from '@/lib/ai/audit'
import { actor, readJsonBody, serverError, toObjectId } from '@/lib/ai/routeUtils'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const PAGE = 40

export async function GET(request) {
  const auth = await requireAiAccess()
  if (!auth.ok) return auth.response
  try {
    const url = new URL(request.url)
    const q = normalizeQuery(url.searchParams.get('q'))
    const cursor = decodeListCursor(url.searchParams.get('cursor'))
    if (!cursor.ok) return aiError(400, 'סמן הדפדוף אינו תקין')

    /** @type {Record<string, any>[]} */
    const and = [{ messageCount: { $gt: 0 } }]
    let rx = null
    const afterCursor = cursor.value ? afterCursorFilter(cursor.value, toObjectId) : null
    if (q) {
      const source = searchRegexSource(q)
      rx = { $regex: source, $options: 'i' }
      // השיחות התואמות בתוכן — הראשונות לפי סדר הרשימה אחרי הסמן (לא קבוצה שרירותית של CONTENT_MATCH_LIMIT)
      const hits = await AiMessage.aggregate(contentMatchPipeline({ rx, conversationsCollection: AiConversation.collection.name, afterCursor, limit: CONTENT_MATCH_LIMIT }))
      and.push({ $or: [{ title: rx }, { createdByName: rx }, { _id: { $in: hits.map((h) => h._id) } }] })
    }
    if (afterCursor) and.push(afterCursor)

    const docs = await AiConversation.find({ $and: and }).sort({ lastMessageAt: -1, _id: -1 }).limit(PAGE + 1).lean()
    const page = docs.slice(0, PAGE)
    const nextCursor = docs.length > PAGE ? encodeListCursor(page[page.length - 1]) : null

    // קטע מתוך התוכן — רק לשיחות שבעמוד הזה
    const snippets = new Map()
    if (rx && page.length) {
      const found = await AiMessage.aggregate([
        { $match: { conversationId: { $in: page.map((c) => c._id) }, kind: { $in: ['user', 'assistant'] }, text: rx } },
        { $sort: { seq: 1 } },
        { $group: { _id: '$conversationId', text: { $first: '$text' } } },
      ])
      const needle = q.slice(0, 100)
      for (const f of found) {
        const s = snippetAround(f.text, needle)
        if (s) snippets.set(String(f._id), s)
      }
    }

    const conversations = page.map((c) => {
      const s = serializeConversation(c)
      const snippet = snippets.get(s.id)
      return snippet ? { ...s, snippet } : s
    })
    return aiJson({ conversations, nextCursor })
  } catch (err) {
    return serverError('list conversations', err)
  }
}

export async function POST(request) {
  const auth = await requireAiAccess()
  if (!auth.ok) return auth.response
  const body = await readJsonBody(request, { optional: true })
  if (!body.ok) return body.response
  const parsed = parseCreateBody(body.value)
  if (!parsed.ok) return aiError(400, parsed.error)
  try {
    const user = actor(auth.user)
    const title = parsed.value.title
    const doc = await AiConversation.create({
      title: title || 'שיחה חדשה',
      titleSource: title ? 'manual' : 'pending',
      createdBy: user.id,
      createdByName: user.name,
      lastMessageAt: new Date(),
    })
    await logAiAction(user, 'conversation.create', { conversationId: doc._id, details: { title: doc.title } })
    return aiJson({ conversation: serializeConversation(doc.toObject()) }, 201)
  } catch (err) {
    return serverError('create conversation', err)
  }
}
