/**
 * עדכון המכסה האישית של משתמש — מנהל כללי בלבד.
 * PUT { sessionLimitUsd?: number|null, weeklyLimitUsd?: number|null, blocked?: boolean, note?: string }
 *   null במכסה = ברירת המחדל. עדכון חלקי (upsert של AiUserLimit), נרשם ביומן (limits.update) עם לפני/אחרי.
 * → { user: <השורה המעודכנת כמו ב-GET /users> }
 */
import { requireAiAdmin, aiJson, aiError, isObjectId } from '@/lib/ai/access'
import { logAiAction } from '@/lib/ai/audit'
import { validateLimitPatch } from '@/lib/ai/adminUsers'
import { updateUserLimit, aiUsersOverview } from '@/lib/ai/adminStore'

export const dynamic = 'force-dynamic'

export async function PUT(request, { params }) {
  const gate = await requireAiAdmin()
  if (!gate.ok) return gate.response
  const { id } = await params
  if (!isObjectId(id)) return aiError(400, 'מזהה משתמש לא תקין')
  const body = await request.json().catch(() => undefined)
  const v = validateLimitPatch(body)
  if (!v.ok) return aiError(v.status, v.error)
  try {
    const r = await updateUserLimit(id, v.set, gate.user)
    if (!r.ok) return aiError(r.status, r.error)
    await logAiAction(gate.user, 'limits.update', { details: { targetUserId: id, targetUserName: r.user.name, before: r.before, after: r.after } })
    const { users } = await aiUsersOverview({ onlyId: id })
    return aiJson({ user: users[0] || null })
  } catch (err) {
    console.error('AI admin user limit PUT failed:', err?.message)
    return aiError(500, 'לא הצלחנו לשמור את המכסה')
  }
}
