/**
 * שירות השיחות: הקצאת מספר סידורי, הוספת הודעות, טעינת ההיסטוריה ל-API (כולל הקבצים) וסריאליזציה לדפדפן.
 * אין כאן מחיקה בכלל — גם לא של הודעה (עקרון המערכת: ההיסטוריה נשמרת לצמיתות).
 */
import AiConversation from '@/models/AiConversation'
import AiMessage from '@/models/AiMessage'
import AiAttachment from '@/models/AiAttachment'
import { getFileFromGridFS } from '@/lib/gridfs-service'
import { attachmentBlock } from './attachments.js'
import { buildApiMessages, assistantText } from './history.js'
import { describeToolCall } from './toolDisplay.js'

/** מספר סידורי חדש להודעה בשיחה (אטומי) */
export async function allocateSeq(conversationId, count = 1) {
  const before = await AiConversation.findOneAndUpdate(
    { _id: conversationId },
    { $inc: { nextSeq: count } },
    { returnDocument: 'before', projection: { nextSeq: 1 } }
  ).lean()
  if (!before) throw new Error('conversation not found')
  return before.nextSeq || 0
}

/**
 * הוספת הודעה (seq מוקצה כאן) ועדכון זמן השיחה.
 * @param {string} conversationId
 * @param {Record<string, any>} fields
 */
export async function appendMessage(conversationId, fields) {
  const seq = await allocateSeq(conversationId)
  const msg = await AiMessage.create({ ...fields, conversationId, seq })
  await AiConversation.updateOne(
    { _id: conversationId },
    { $set: { lastMessageAt: new Date() }, $inc: { messageCount: fields.kind === 'tool_results' ? 0 : 1 } }
  )
  return msg
}

/** כל ההודעות של שיחה, לפי הסדר */
export function loadMessages(conversationId) {
  return AiMessage.find({ conversationId }).sort({ seq: 1 }).lean()
}

/**
 * ההיסטוריה ל-API, עם בלוקי הקבצים (נקראים מ-GridFS; PDF ותמונות — base64).
 * blockCache — מטמון אופציונלי של בלוקים שכבר נבנו (מזהה קובץ → בלוק), לכל אורך תור אחד של הסוכן:
 * קובץ לא משתנה ולא נמחק אחרי ההעלאה, כך שאין צורך לקרוא אותו שוב מ-GridFS בכל סבב כלים.
 * @param {any[]} messages  מ-loadMessages
 * @param {{ blockCache?: Map<string, any> }} [options]
 */
export async function buildHistoryForApi(messages, { blockCache } = {}) {
  const ids = [...new Set(messages.flatMap((m) => (m.kind === 'user' ? (m.attachments || []).map(String) : [])))]
  const blocks = new Map()
  const missing = []
  for (const id of ids) {
    if (blockCache?.has(id)) blocks.set(id, blockCache.get(id))
    else missing.push(id)
  }
  const atts = missing.length ? await AiAttachment.find({ _id: { $in: missing } }).lean() : []
  for (const a of atts) {
    const needsBytes = a.kind === 'pdf' || a.kind === 'image'
    const buffer = needsBytes ? await getFileFromGridFS(a.gridfsId) : null
    const block = attachmentBlock(a, buffer)
    blocks.set(String(a._id), block)
    blockCache?.set(String(a._id), block)
  }
  return buildApiMessages(
    messages.map((m) => ({
      kind: m.kind,
      text: m.text,
      content: m.content,
      userName: m.userName,
      stopReason: m.stopReason,
      toolResultsDraft: m.toolResultsDraft,
      // קובץ שאינו קיים עוד (לא אמור לקרות — אין מחיקה) פשוט לא נשלח
      attachmentBlocks: m.kind === 'user' ? (m.attachments || []).map((id) => blocks.get(String(id))).filter(Boolean) : undefined,
    }))
  )
}

/** סיכום החשיבה הגלויה (display: summarized) מתוך בלוקי ה-thinking */
function thinkingSummary(content) {
  if (!Array.isArray(content)) return ''
  return content.filter((b) => b?.type === 'thinking' && b.thinking).map((b) => b.thinking).join('\n\n')
}

/** הפעלות הכלים בתשובה (כולל כלי שרת כמו חיפוש ברשת) — לתצוגה */
function toolCalls(content) {
  if (!Array.isArray(content)) return []
  return content
    .filter((b) => b?.type === 'tool_use' || b?.type === 'server_tool_use')
    .map((b) => ({ id: b.id, name: b.name, ...describeToolCall(b.name, b.input), server: b.type === 'server_tool_use' }))
}

/** תוצאות כלים (מהודעת tool_results) — לתצוגה: הצלחה/שגיאה וקטע קצר */
function toolResults(content) {
  if (!Array.isArray(content)) return []
  return content
    .filter((b) => b?.type === 'tool_result')
    .map((b) => {
      const text = typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.filter((c) => c?.type === 'text').map((c) => c.text).join('\n') : ''
      return { toolUseId: b.tool_use_id, isError: Boolean(b.is_error), preview: text.slice(0, 1500) }
    })
}

/**
 * הודעה לדפדפן — בלי בלוקי ה-API הגולמיים (חתימות וכו').
 * @param {any} m  הודעה (lean)
 * @param {Map<string, any>} [attachmentsById]
 */
export function serializeMessage(m, attachmentsById = new Map()) {
  const base = {
    id: String(m._id),
    seq: m.seq,
    kind: m.kind,
    userName: m.userName || null,
    status: m.status,
    model: m.model || null,
    error: m.error || null,
    stopReason: m.stopReason || null,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
    copiedFrom: m.copiedFrom ? String(m.copiedFrom) : null,
  }
  if (m.kind === 'user') {
    return {
      ...base,
      text: m.text || '',
      attachments: (m.attachments || []).map((id) => attachmentsById.get(String(id))).filter(Boolean),
    }
  }
  if (m.kind === 'tool_results') return { ...base, results: toolResults(m.content) }
  return {
    ...base,
    text: m.status === 'streaming' ? m.text || '' : assistantText(m.content) || m.text || '',
    thinking: thinkingSummary(m.content),
    tools: toolCalls(m.content),
    actions: (m.actions || []).map((a) => ({
      toolUseId: a.toolUseId,
      name: a.name,
      status: a.status,
      preview: a.preview,
      result: a.result,
      decidedByName: a.decidedByName || null,
      decidedAt: a.decidedAt || null,
    })),
    fallback: Array.isArray(m.content) && m.content.some((b) => b?.type === 'fallback'),
    compacted: Array.isArray(m.content) && m.content.some((b) => b?.type === 'compaction'),
  }
}

/** מפת הקבצים של רשימת הודעות (לסריאליזציה) */
export async function attachmentsMap(messages) {
  const ids = [...new Set(messages.flatMap((m) => (m.attachments || []).map(String)))]
  if (!ids.length) return new Map()
  const atts = await AiAttachment.find({ _id: { $in: ids } }).select('filename kind size contentType').lean()
  return new Map(atts.map((a) => [String(a._id), { id: String(a._id), filename: a.filename, kind: a.kind, size: a.size, contentType: a.contentType }]))
}

/** שיחה לדפדפן */
export function serializeConversation(c) {
  return {
    id: String(c._id),
    title: c.title,
    titleSource: c.titleSource,
    createdByName: c.createdByName,
    createdAt: c.createdAt,
    lastMessageAt: c.lastMessageAt,
    messageCount: c.messageCount || 0,
    forkCount: c.forkCount || 0,
    lastModel: c.lastModel || null,
    forkedFrom: c.forkedFrom?.conversationId
      ? { conversationId: String(c.forkedFrom.conversationId), messageId: c.forkedFrom.messageId ? String(c.forkedFrom.messageId) : null, title: c.forkedFrom.title || null }
      : null,
    activeRun: c.activeRun ? { userName: c.activeRun.userName, startedAt: c.activeRun.startedAt, stopRequested: Boolean(c.activeRun.stopRequested) } : null,
    updatedAt: c.updatedAt,
  }
}
