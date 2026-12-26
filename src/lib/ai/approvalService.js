/**
 * אישורי פעולות כתיבה מול ה-DB: הכרעה אטומית, שמירת תוצאת הביצוע, וסגירת הודעה שממתינה לאישור
 * (הודעת tool_results אחת עם הטיוטה + תוצאה לכל פעולה). הטקסטים והחישובים — actionResults.js (טהור).
 *
 * כל מי שמשנה הודעה שממתינה לאישור (ראוט ה-actions, ושליחת הודעה חדשה שדוחה אוטומטית) מחזיק את נעילת
 * הריצה של השיחה (runLock.js) — גם בזמן ביצוע הפעולה בגיטהאב. לכן, תחת הנעילה, פעולה שנשארה ב-approved
 * היא בהכרח שארית של תהליך שנפל באמצע הביצוע.
 */
import AiMessage from '@/models/AiMessage'
import { appendMessage } from './conversationService.js'
import { autoRejectedResult, buildToolResultsContent, hasPendingActions, interruptedResult } from './actionResults.js'

/**
 * הכרעה אטומית בפעולה אחת: רק אם היא עדיין pending (הכרעה כפולה — null).
 * @param {{ conversationId: string, messageId: string, toolUseId: string, decision: 'approve'|'reject', user: { id: string, name: string } }} p
 * @returns {Promise<any|null>} ההודעה אחרי העדכון (lean), או null
 */
export function claimDecision({ conversationId, messageId, toolUseId, decision, user }) {
  return AiMessage.findOneAndUpdate(
    { _id: messageId, conversationId, kind: 'assistant', status: 'awaiting_approval', actions: { $elemMatch: { toolUseId, status: 'pending' } } },
    {
      $set: {
        'actions.$.status': decision === 'approve' ? 'approved' : 'rejected',
        'actions.$.decidedBy': user.id,
        'actions.$.decidedByName': user.name,
        'actions.$.decidedAt': new Date(),
      },
    },
    { returnDocument: 'after' }
  ).lean()
}

/**
 * שמירת תוצאת הביצוע של פעולה שאושרה (approved → done/failed).
 * @param {{ messageId: string, toolUseId: string, outcome: { status: 'done'|'failed', result: any } }} p
 */
export function recordExecution({ messageId, toolUseId, outcome }) {
  return AiMessage.findOneAndUpdate(
    { _id: messageId, actions: { $elemMatch: { toolUseId, status: 'approved' } } },
    { $set: { 'actions.$.status': outcome.status, 'actions.$.result': outcome.result } },
    { returnDocument: 'after' }
  ).lean()
}

/**
 * סגירת הודעה שממתינה לאישור — רק בזמן שהנעילה של השיחה מוחזקת.
 *
 * autoReject: נשלחה הודעה חדשה במקום אישור — כל הפעולות הממתינות נדחות (decidedBy = השולח).
 * בלי autoReject: נסגרת רק אם לא נשארו פעולות ממתינות.
 *
 * @param {{ conversationId: string, messageId: string, user: { id: string, name: string }, runId: string, autoReject?: boolean }} p
 * @returns {Promise<{ closed: false, message: any|null } | { closed: true, message: any, toolResults: any }>}
 *   message — הודעת ה-assistant אחרי העדכון (lean); toolResults — הודעת ה-tool_results שנוספה
 */
export async function closeAwaitingApproval({ conversationId, messageId, user, runId, autoReject = false }) {
  const base = { _id: messageId, conversationId, status: 'awaiting_approval' }
  if (autoReject) {
    await AiMessage.updateOne(
      { ...base, actions: { $elemMatch: { status: 'pending' } } },
      {
        $set: {
          'actions.$[a].status': 'rejected',
          'actions.$[a].result': autoRejectedResult(),
          'actions.$[a].decidedBy': user.id,
          'actions.$[a].decidedByName': user.name,
          'actions.$[a].decidedAt': new Date(),
        },
      },
      { arrayFilters: [{ 'a.status': 'pending' }] }
    )
  }
  // שארית של ביצוע שנקטע (ראו למעלה) — failed עם "לא ידוע אם הושלמה"
  await AiMessage.updateOne(
    { ...base, actions: { $elemMatch: { status: 'approved' } } },
    { $set: { 'actions.$[a].status': 'failed', 'actions.$[a].result': interruptedResult() } },
    { arrayFilters: [{ 'a.status': 'approved' }] }
  )

  const msg = await AiMessage.findOne(base).lean()
  if (!msg) return { closed: false, message: null }
  if (hasPendingActions(msg.actions)) return { closed: false, message: msg }

  const content = buildToolResultsContent(msg.toolResultsDraft, msg.actions)
  const completed = await AiMessage.findOneAndUpdate(base, { $set: { status: 'complete' } }, { returnDocument: 'after' }).lean()
  if (!completed) return { closed: false, message: null }
  try {
    const toolResults = await appendMessage(conversationId, { kind: 'tool_results', content, status: 'complete', runId, userId: user.id, userName: user.name })
    return { closed: true, message: completed, toolResults: toolResults.toObject() }
  } catch (err) {
    // בלי הודעת התוצאות ההודעה חייבת לחזור להמתנה — אחרת המודל יקבל "לא בוצע" על פעולה שבוצעה
    await AiMessage.updateOne({ _id: messageId, status: 'complete' }, { $set: { status: 'awaiting_approval' } }).catch(() => {})
    throw err
  }
}
