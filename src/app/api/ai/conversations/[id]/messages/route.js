// POST /api/ai/conversations/[id]/messages → SSE — שליחת הודעה (או ניסיון חוזר) והרצת הסוכן.
//
// סדר (החוזה: docs/ai-chat/API.md): הרשאה → קלט → מכסה ותקרה → touchUserWindows → נעילת ריצה →
// דחייה אוטומטית של פעולות שממתינות לאישור (+ הודעת tool_results) → שמירת הודעת המשתמש ושיוך הקבצים →
// message.send ביומן → runAgentTurn ברקע → זרם האירועים. שגיאות לפני פתיחת הזרם — JSON.
// הריצה ממשיכה בשרת גם אם הדפדפן התנתק; הנעילה משתחררת בסוף הריצה (agent.js), או כאן אם נכשלנו לפניה.
import mongoose from 'mongoose'
import AiConversation from '@/models/AiConversation'
import AiMessage from '@/models/AiMessage'
import AiAttachment from '@/models/AiAttachment'
import { aiError, aiJson, isObjectId, requireAiAccess } from '@/lib/ai/access'
import { getAiSettings, getApiKey } from '@/lib/ai/settings'
import { getMonthlySpend, getUserQuota, touchUserWindows } from '@/lib/ai/usageStore'
import { clientQuota } from '@/lib/ai/clientQuota'
import { acquireRun, releaseRun } from '@/lib/ai/runLock'
import { runAgentTurn } from '@/lib/ai/agent'
import { appendMessage, attachmentsMap, serializeConversation, serializeMessage } from '@/lib/ai/conversationService'
import { closeAwaitingApproval } from '@/lib/ai/approvalService'
import { ATTACHMENT_LIMITS, requestWeight } from '@/lib/ai/attachments'
import { parseSendBody } from '@/lib/ai/requestBodies'
import { fallbackTitle } from '@/lib/ai/prompts'
import { logAiAction } from '@/lib/ai/audit'
import { createEventStream } from '@/lib/ai/runStream'
import { SSE_HEADERS } from '@/lib/ai/sse'
import { actor, readJsonBody, serverError } from '@/lib/ai/routeUtils'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const NOT_FOUND = 'השיחה לא נמצאה'
const NOT_CONFIGURED = 'מפתח ה-API של Anthropic עוד לא הוגדר. מנהל המערכת צריך להזין אותו במסך הניהול.'
const BUDGET_EXCEEDED = 'תקרת ההוצאה החודשית של מערכת ה-AI נוצלה. מנהל המערכת יכול להגדיל את התקרה.'
const DUPLICATE = 'ההודעה הזו כבר נשלחה'
const ATTACHMENTS_INVALID = 'אחד הקבצים לא נמצא, הועלה על ידי משתמש אחר או כבר צורף להודעה. אפשר להעלות אותו שוב.'

/** שגיאה שמוחזרת כ-JSON לפני פתיחת הזרם */
class SendError extends Error {
  /** @param {number} status @param {Record<string, any>} body */
  constructor(status, body) {
    super(body.error)
    this.status = status
    this.body = body
  }
}

const isDuplicateKey = (err) => err?.code === 11000 && /clientRequestId/.test(String(err?.message || JSON.stringify(err?.keyPattern || {})))

function busyBody(holder) {
  const who = holder?.userName ? ` (ביקש/ה: ${holder.userName})` : ''
  return { code: 'busy', holder: holder ? { userName: holder.userName || null, startedAt: holder.startedAt || null } : null, error: `תשובה אחרת נכתבת כרגע בשיחה הזו${who}. אפשר לשלוח כשהיא תסתיים.` }
}

/** משקל הקבצים שכבר נשלחים בשיחה (כולל קבצים שהועתקו בהסתעפות — לפי ההודעות, לא לפי שיוך הקובץ) */
async function conversationAttachmentWeight(conversationId) {
  const rows = await AiMessage.find({ conversationId, kind: 'user', 'attachments.0': { $exists: true } }).select('attachments').lean()
  const ids = [...new Set(rows.flatMap((r) => (r.attachments || []).map(String)))]
  if (!ids.length) return 0
  const atts = await AiAttachment.find({ _id: { $in: ids } }).select('kind size extractedText').lean()
  return atts.reduce((sum, a) => sum + requestWeight(a), 0)
}

/** ביטול שיוך קבצים להודעה שלא נשמרה (לא מחיקה — הקובץ חוזר להיות זמין לשליחה) */
function unlinkAttachments(messageId) {
  return AiAttachment.updateMany({ messageId }, { $set: { messageId: null, conversationId: null } })
}

/**
 * כישלון לפני תחילת הריצה: אם הודעת המשתמש לא נשמרה — הקבצים ששויכו אליה משתחררים (אחרת הם מצביעים על
 * הודעה שאינה קיימת, וכל שליחה חוזרת שלהם נדחית). אם ההודעה כן נשמרה (גם כשצעד מאוחר יותר נכשל, ואפילו
 * בתוך appendMessage אחרי היצירה) — הקבצים נשארים משויכים אליה. נבדק מול ה-DB, לא לפי מה שהספקנו לראות.
 */
async function releaseUnsavedAttachments(messageId) {
  if (await AiMessage.exists({ _id: messageId })) return
  await unlinkAttachments(messageId)
}

export async function POST(request, { params }) {
  const auth = await requireAiAccess()
  if (!auth.ok) return auth.response
  const user = actor(auth.user)
  const { id } = await params
  if (!isObjectId(id)) return aiError(404, NOT_FOUND)
  const raw = await readJsonBody(request)
  if (!raw.ok) return raw.response
  const parsed = parseSendBody(raw.value)
  if (!parsed.ok) return aiError(400, parsed.error)
  const body = parsed.value

  try {
    const conversation = await AiConversation.findById(id).select('titleSource').lean()
    if (!conversation) return aiError(404, NOT_FOUND)
    if (await AiMessage.exists({ conversationId: id, clientRequestId: body.clientRequestId })) return aiError(409, DUPLICATE, { code: 'duplicate' })

    const settings = await getAiSettings()
    if (!getApiKey(settings)) return aiError(503, NOT_CONFIGURED, { code: 'not_configured' })

    /** @type {any[]} */
    let attachments = []
    if (body.attachments.length) {
      const found = await AiAttachment.find({ _id: { $in: body.attachments } }).select('uploadedBy messageId kind size extractedText filename').lean()
      const byId = new Map(found.map((a) => [String(a._id), a]))
      attachments = body.attachments.map((aid) => byId.get(aid))
      if (attachments.some((a) => !a || String(a.uploadedBy) !== user.id || a.messageId)) return aiError(400, ATTACHMENTS_INVALID)
      const existing = await conversationAttachmentWeight(id)
      const added = attachments.reduce((sum, a) => sum + requestWeight(a), 0)
      if (existing + added > ATTACHMENT_LIMITS.maxConversationBytes) {
        const mb = Math.round(ATTACHMENT_LIMITS.maxConversationBytes / (1024 * 1024))
        return aiError(400, `הקבצים בשיחה הזו חורגים מהגודל המרבי (${mb}MB בסך הכול). אפשר לפתוח שיחה חדשה ולצרף בה את הקבצים.`)
      }
    }
    if (body.retry && !(await AiMessage.exists({ conversationId: id, kind: 'user' }))) return aiError(400, 'אין בשיחה הודעה שאפשר לנסות עליה שוב')

    const now = new Date()
    const status = await getUserQuota(user.id, settings, now)
    if (status.exceeded) {
      const quota = clientQuota(status, { isAdmin: user.isAdmin, now })
      return aiError(429, quota.message || 'ניצלת את מכסת השימוש', { code: 'quota', quota })
    }
    const month = await getMonthlySpend(settings, now)
    if (month.exceeded) return aiError(429, BUDGET_EXCEEDED, { code: 'budget' })
    await touchUserWindows(user.id, now)

    const lock = await acquireRun(id, user)
    if (!lock.ok) return aiJson(busyBody(lock.holder), 409)
    const runId = lock.runId
    const messageId = new mongoose.Types.ObjectId()
    let started = false
    try {
      // שיוך הקבצים קודם (אטומי: רק קבצים של השולח שעוד לא שויכו); כל כישלון עד שמירת ההודעה משחרר אותם
      if (attachments.length) {
        const claim = await AiAttachment.updateMany(
          { _id: { $in: body.attachments }, uploadedBy: user.id, messageId: null },
          { $set: { messageId, conversationId: id } }
        )
        if (claim.modifiedCount !== attachments.length) throw new SendError(400, { error: ATTACHMENTS_INVALID })
      }

      // פעולות שממתינות לאישור בתשובה האחרונה — נדחות אוטומטית (השולח בחר לכתוב במקום לאשר)
      /** @type {any[]} */
      const updatedMessages = []
      let autoRejected = 0
      const last = await AiMessage.findOne({ conversationId: id }).sort({ seq: -1 }).select('kind status actions').lean()
      if (last?.kind === 'assistant' && last.status === 'awaiting_approval') {
        autoRejected = (last.actions || []).filter((a) => a.status === 'pending').length
        const closed = await closeAwaitingApproval({ conversationId: id, messageId: String(last._id), user, runId, autoReject: true })
        if (closed.message) updatedMessages.push(closed.message)
        if (closed.closed) updatedMessages.push(closed.toolResults)
      }

      let userMessage = null
      if (!body.retry) {
        try {
          const doc = await appendMessage(id, {
            _id: messageId,
            kind: 'user',
            text: body.text,
            attachments: body.attachments,
            userId: user.id,
            userName: user.name,
            clientRequestId: body.clientRequestId,
            status: 'complete',
          })
          userMessage = doc.toObject()
        } catch (err) {
          if (isDuplicateKey(err)) throw new SendError(409, { error: DUPLICATE, code: 'duplicate' })
          throw err
        }
        // ההודעה הראשונה בשיחה חדשה: כותרת זמנית עד שהכותרת האוטומטית תיווצר אחרי התשובה (titles.js)
        if (conversation.titleSource === 'pending' && !(await AiMessage.exists({ conversationId: id, kind: 'user', _id: { $ne: messageId } }))) {
          const source = body.text.trim() ? body.text : attachments.map((a) => a.filename).join(', ')
          await AiConversation.updateOne({ _id: id, titleSource: 'pending' }, { $set: { title: fallbackTitle(source) } })
        }
      }

      await logAiAction(user, 'message.send', {
        conversationId: id,
        details: { messageId: userMessage ? String(messageId) : null, retry: body.retry, attachments: attachments.length, model: body.model, autoRejected },
      })

      const fresh = await AiConversation.findById(id).lean()
      const atts = userMessage ? await attachmentsMap([userMessage]) : new Map()
      const stream = createEventStream({ signal: request.signal })
      stream.send('accepted', { conversation: serializeConversation(fresh), ...(userMessage ? { userMessage: serializeMessage(userMessage, atts) } : {}) })
      for (const m of updatedMessages) stream.send('message', { message: serializeMessage(m) })
      // נרשמים לאירועי הריצה לפני שהיא מתחילה — שום אירוע לא הולך לאיבוד
      stream.attachRun(runId)
      started = true
      runAgentTurn({ conversationId: id, runId, user, modelId: body.model }).catch((err) => console.error('[ai] runAgentTurn crashed:', err?.message || err))
      return new Response(stream.stream, { headers: SSE_HEADERS })
    } catch (err) {
      if (!started) {
        if (attachments.length) await releaseUnsavedAttachments(messageId).catch(() => {})
        await releaseRun(id, runId).catch(() => {})
      }
      if (err instanceof SendError) return aiJson(err.body, err.status)
      throw err
    }
  } catch (err) {
    return serverError('send message', err)
  }
}
