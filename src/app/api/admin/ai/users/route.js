/**
 * משתמשי ה-AI ומכסותיהם — מנהל כללי בלבד.
 * GET → { users: [{ id, name, email, roles, overrides, effective, quota, month, lastActivityAt }], defaults }
 * overrides — המכסה האישית (null = ברירת המחדל); effective — מה שחל בפועל; quota — הניצול בחלון הנוכחי (אחוז ודולר).
 */
import { requireAiAdmin, aiJson, aiError } from '@/lib/ai/access'
import { aiUsersOverview } from '@/lib/ai/adminStore'

export const dynamic = 'force-dynamic'

export async function GET() {
  const gate = await requireAiAdmin()
  if (!gate.ok) return gate.response
  try {
    return aiJson(await aiUsersOverview())
  } catch (err) {
    console.error('AI admin users failed:', err?.message)
    return aiError(500, 'לא הצלחנו לטעון את רשימת המשתמשים')
  }
}
