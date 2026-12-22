// POST /api/ai/conversations/[id]/actions → SSE — אישור או דחייה של פעולת כתיבה לגיטהאב שהסוכן הציע.
//
// הנעילה של השיחה נלקחת לפני ההכרעה ומוחזקת גם בזמן הביצוע בגיטהאב (כך שאי אפשר לשלוח הודעה חדשה,
// שהייתה דוחה פעולות, באמצע ביצוע). ההכרעה אטומית — רק פעולה ב-pending; הכרעה כפולה → 409.
// אחרי ההכרעה נפתח הזרם: accepted → (ביצוע) → decided → אם נשארו פעולות ממתינות: done עם awaiting_approval;
// אחרת: הודעת tool_results, בדיקת מכסה/תקרה, והסוכן ממשיך באותו זרם. החוזה: docs/ai-chat/API.md.
import AiConversation from '@/models/AiConversation'
import AiMessage from '@/models/AiMessage'
import { aiError, aiJson, isObjectId, requireAiAccess } from '@/lib/ai/access'
import { getAiSettings } from '@/lib/ai/settings'
import { getMonthlySpend, getUserQuota, touchUserWindows } from '@/lib/ai/usageStore'
import { quotaBlockMessage } from '@/lib/ai/quota'
import { acquireRun, heartbeat, releaseRun } from '@/lib/ai/runLock'
import { runAgentTurn } from '@/lib/ai/agent'
import { serializeConversation, serializeMessage } from '@/lib/ai/conversationService'
import { claimDecision, closeAwaitingApproval, recordExecution } from '@/lib/ai/approvalService'
import { executionOutcome } from '@/lib/ai/actionResults'
import { executeWriteAction } from '@/lib/ai/githubTools'
import { parseDecisionBody } from '@/lib/ai/requestBodies'
import { logAiAction } from '@/lib/ai/audit'
import { createEventStream } from '@/lib/ai/runStream'
import { SSE_HEADERS } from '@/lib/ai/sse'
import { actor, readJsonBody, serverError } from '@/lib/ai/routeUtils'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const NOT_FOUND = 'השיחה לא נמצאה'
const ALREADY_DECIDED = 'כבר הוכרע בפעולה הזו'
const BUDGET_EXCEEDED = 'תקרת ההוצאה החודשית של מערכת ה-AI נוצלה. הפעולה נשמרה, אבל הסוכן לא ימשיך עד שמנהל המערכת יגדיל את התקרה.'
// ביצוע בגיטהאב יכול לקחת זמן (קבצים רבים) — הנעילה נשמרת חיה
const HEARTBEAT_MS = 20_000

export async function POST(request, { params }) {
  const auth = await requireAiAccess()
  if (!auth.ok) return auth.response
  const user = actor(auth.user)
  const { id } = await params
  if (!isObjectId(id)) return aiError(404, NOT_FOUND)
  const raw = await readJsonBody(request)
  if (!raw.ok) return raw.response
  const parsed = parseDecisionBody(raw.value)
  if (!parsed.ok) return aiError(400, parsed.error)
  const { messageId, toolUseId, decision } = parsed.value

  let runId = null
  let handedOff = false
  try {
    if (!(await AiConversation.exists({ _id: id }))) return aiError(404, NOT_FOUND)
    const message = await AiMessage.findOne({ _id: messageId, conversationId: id, kind: 'assistant' }).select('status actions model').lean()
    if (!message) return aiError(404, 'ההודעה לא נמצאה')
    const action = (message.actions || []).find((a) => a.toolUseId === toolUseId)
    if (!action) return aiError(404, 'הפעולה לא נמצאה')
    if (action.status !== 'pending' || message.status !== 'awaiting_approval') return aiError(409, ALREADY_DECIDED, { code: 'already_decided' })

    const settings = await getAiSettings()
    const lock = await acquireRun(id, user)
    if (!lock.ok) {
      const who = lock.holder?.userName ? ` (${lock.holder.userName})` : ''
      return aiJson(
        { code: 'busy', holder: lock.holder ? { userName: lock.holder.userName || null, startedAt: lock.holder.startedAt || null } : null, error: `פעולה אחרת מתבצעת כרגע בשיחה הזו${who}. אפשר לנסות שוב בעוד רגע.` },
        409
      )
    }
    runId = lock.runId

    const claimed = await claimDecision({ conversationId: id, messageId, toolUseId, decision, user })
    if (!claimed) {
      await releaseRun(id, runId)
      return aiError(409, ALREADY_DECIDED, { code: 'already_decided' })
    }

    const conversation = await AiConversation.findById(id).lean()
    const stream = createEventStream({ signal: request.signal })
    stream.send('accepted', { conversation: serializeConversation(conversation) })
    handedOff = true
    // ההמשך ברקע: ממשיך גם אם הדפדפן התנתק (הזרם רק מפסיק לשדר)
    continueAfterDecision({
      stream,
      conversationId: id,
      runId,
      user,
      messageId,
      action: claimed.actions.find((a) => a.toolUseId === toolUseId),
      decision,
      settings,
      modelId: message.model || null,
    }).catch((err) => console.error('[ai] action continuation crashed:', err?.message || err))
    return new Response(stream.stream, { headers: SSE_HEADERS })
  } catch (err) {
    if (runId && !handedOff) await releaseRun(id, runId).catch(() => {})
    return serverError('decide action', err)
  }
}

/**
 * ביצוע (באישור), תיעוד, ואז המתנה לשאר הפעולות או המשך הסוכן. מחזיק את הנעילה עד שהיא עוברת ל-runAgentTurn.
 * @param {{ stream: ReturnType<typeof createEventStream>, conversationId: string, runId: string, user: any, messageId: string, action: any, decision: 'approve'|'reject', settings: any, modelId: string|null }} p
 */
async function continueAfterDecision({ stream, conversationId, runId, user, messageId, action, decision, settings, modelId }) {
  let runStarted = false
  const timer = setInterval(() => {
    heartbeat(conversationId, runId).catch(() => {})
  }, HEARTBEAT_MS)
  const finish = (status) => {
    stream.send('done', { status })
    stream.close()
  }
  try {
    const repo = action?.preview?.repo || null
    if (decision === 'approve') {
      let r
      try {
        // expected: המצב שעליו חושבה התצוגה שאושרה — ענף שהשתנה מאז נכשל בלי כתיבה
        r = await executeWriteAction(action.name, action.input, settings, { expected: action.preview || null })
      } catch (err) {
        r = { ok: false, error: `GitHub request failed: ${err?.message || err}` }
      }
      const outcome = executionOutcome(r)
      await recordExecution({ messageId, toolUseId: action.toolUseId, outcome })
      await logAiAction(user, 'github.approve', { conversationId, details: { messageId, toolUseId: action.toolUseId, name: action.name, repo, status: outcome.status, result: outcome.result } })
    } else {
      await logAiAction(user, 'github.reject', { conversationId, details: { messageId, toolUseId: action.toolUseId, name: action.name, repo } })
    }
    clearInterval(timer)

    const closed = await closeAwaitingApproval({ conversationId, messageId, user, runId })
    if (!closed.closed) {
      // נשארו פעולות שממתינות להכרעה (או שההודעה כבר נסגרה במקום אחר)
      const current = closed.message || (await AiMessage.findById(messageId).lean())
      await releaseRun(conversationId, runId)
      if (current) stream.send('decided', { message: serializeMessage(current) })
      finish('awaiting_approval')
      return
    }
    stream.send('decided', { message: serializeMessage(closed.message) })
    stream.send('message', { message: serializeMessage(closed.toolResults) })

    // לפני המשך הריצה — מכסה ותקרה (הפעולה עצמה כבר בוצעה ונשמרה)
    const now = new Date()
    const status = await getUserQuota(user.id, settings, now)
    const month = status.exceeded ? null : await getMonthlySpend(settings, now)
    const blocked = status.exceeded ? quotaBlockMessage(status, now) : month?.exceeded ? BUDGET_EXCEEDED : null
    if (blocked) {
      await releaseRun(conversationId, runId)
      stream.send('error', { message: blocked })
      finish('error')
      return
    }
    await touchUserWindows(user.id, now)
    stream.attachRun(runId)
    runStarted = true
    await runAgentTurn({ conversationId, runId, user, modelId })
  } catch (err) {
    console.error('[ai] action continuation failed:', err?.message || err)
    if (!runStarted) {
      await releaseRun(conversationId, runId).catch(() => {})
      stream.send('error', { message: 'אירעה שגיאה בטיפול בפעולה. אפשר לרענן ולנסות שוב.' })
      finish('error')
    }
  } finally {
    clearInterval(timer)
  }
}
