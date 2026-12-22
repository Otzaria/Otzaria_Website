/**
 * כתיבה ליומן הפעולות של ה-AI. כשל בכתיבה ליומן לא מפיל את הפעולה עצמה — רק נרשם ללוג השרת.
 */
import AiAuditLog from '@/models/AiAuditLog'

/**
 * @param {{ id: string, name: string }} user
 * @param {string} action  אחד מ-AI_AUDIT_ACTIONS
 * @param {{ conversationId?: any, details?: any }} [extra]
 */
export async function logAiAction(user, action, { conversationId = null, details = null } = {}) {
  try {
    await AiAuditLog.create({ userId: user?.id || null, userName: user?.name || null, action, conversationId, details })
  } catch (err) {
    console.error('AI audit log failed:', action, err?.message)
  }
}
