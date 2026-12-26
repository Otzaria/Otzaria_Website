/**
 * "תשובת AI אחת בכל פעם בכל שיחה": נעילה אטומית על AiConversation.activeRun.
 *
 * הנעילה נלקחת רק כשאין ריצה, או כשהריצה הקיימת "מתה" (heartbeat ישן מ-STALE_MS — התהליך נפל או הופעל
 * מחדש). ריצה פעילה מעדכנת heartbeat בכל שמירה ביניים. בלקיחת נעילה מתה — הודעות שנשארו "בכתיבה"
 * מסומנות כשגיאה, כדי שלא יוצגו כאילו עוד נכתבות.
 */
import { randomUUID } from 'crypto'
import AiConversation from '@/models/AiConversation'
import AiMessage from '@/models/AiMessage'

export const STALE_MS = 90 * 1000

/**
 * משחרר ריצה שנקטעה גם בזמן צפייה: הממשק חוסם שליחה כשיש activeRun, ולכן אי אפשר להסתמך רק על acquireRun.
 * התנאי נבדק בכתיבה האטומית — heartbeat שהתחדש בינתיים או נעילה חדשה לעולם לא משתחררים כאן.
 */
export async function recoverStaleRun(conversationId, activeRun) {
  if (!activeRun || new Date(activeRun.heartbeatAt).getTime() >= Date.now() - STALE_MS) return false
  const before = await AiConversation.findOneAndUpdate(
    { _id: conversationId, 'activeRun.heartbeatAt': { $lt: new Date(Date.now() - STALE_MS) } },
    { $set: { activeRun: null } },
    { returnDocument: 'before', projection: { activeRun: 1 } }
  ).lean()
  if (!before?.activeRun?.runId) return false
  await AiMessage.updateMany(
    { conversationId, runId: before.activeRun.runId, status: 'streaming' },
    { $set: { status: 'error', error: 'התשובה נקטעה (השרת הופעל מחדש). אפשר לנסות שוב.' } }
  )
  return true
}

/**
 * @param {string} conversationId
 * @param {{ id: string, name: string }} user
 * @returns {Promise<{ ok: true, runId: string } | { ok: false, holder: { userName?: string, startedAt?: Date } | null }>}
 */
export async function acquireRun(conversationId, user) {
  const now = new Date()
  const runId = randomUUID()
  const before = await AiConversation.findOneAndUpdate(
    { _id: conversationId, $or: [{ activeRun: null }, { 'activeRun.heartbeatAt': { $lt: new Date(now.getTime() - STALE_MS) } }] },
    { $set: { activeRun: { runId, userId: user.id, userName: user.name, startedAt: now, heartbeatAt: now, stopRequested: false } } },
    { returnDocument: 'before', projection: { activeRun: 1 } }
  ).lean()
  if (!before) {
    const current = await AiConversation.findById(conversationId).select('activeRun').lean()
    return { ok: false, holder: current?.activeRun ? { userName: current.activeRun.userName, startedAt: current.activeRun.startedAt } : null }
  }
  if (before.activeRun?.runId) {
    // הנעילה הקודמת מתה — סוגרים את מה שנשאר באמצע
    await AiMessage.updateMany(
      { conversationId, runId: before.activeRun.runId, status: 'streaming' },
      { $set: { status: 'error', error: 'התשובה נקטעה (השרת הופעל מחדש). אפשר לנסות שוב.' } }
    )
  }
  return { ok: true, runId }
}

/** עדכון heartbeat; מחזיר האם התבקשה עצירה (או שהנעילה כבר לא שלנו) */
export async function heartbeat(conversationId, runId) {
  const doc = await AiConversation.findOneAndUpdate(
    { _id: conversationId, 'activeRun.runId': runId },
    { $set: { 'activeRun.heartbeatAt': new Date() } },
    { returnDocument: 'after', projection: { 'activeRun.stopRequested': 1 } }
  ).lean()
  return { lost: !doc, stopRequested: Boolean(doc?.activeRun?.stopRequested) }
}

export async function releaseRun(conversationId, runId) {
  await AiConversation.updateOne({ _id: conversationId, 'activeRun.runId': runId }, { $set: { activeRun: null } })
}

/** בקשת עצירה לריצה הפעילה בשיחה (כל משתמש מורשה רשאי לעצור) */
export async function requestStop(conversationId) {
  const r = await AiConversation.updateOne({ _id: conversationId, activeRun: { $ne: null } }, { $set: { 'activeRun.stopRequested': true } })
  return r.modifiedCount > 0
}
