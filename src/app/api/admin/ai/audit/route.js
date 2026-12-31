/**
 * יומן הפעולות של מערכת ה-AI — מנהל כללי בלבד.
 * GET ?page=&pageSize=&action=&user= → { entries, total, page, pageSize, pageCount, actions }
 * action — רק מתוך AI_AUDIT_ACTIONS (אחר — בלי סינון); user — חלק משם המשתמש, כטקסט רגיל (לא regex).
 */
import { requireAiAdmin, aiJson, aiError } from '@/lib/ai/access'
import { AI_AUDIT_ACTIONS } from '@/models/AiAuditLog'
import { parseAuditQuery } from '@/lib/ai/adminUsers'
import { auditPage } from '@/lib/ai/adminStore'

export const dynamic = 'force-dynamic'

export async function GET(request) {
  const gate = await requireAiAdmin()
  if (!gate.ok) return gate.response
  try {
    const query = parseAuditQuery(new URL(request.url).searchParams, AI_AUDIT_ACTIONS)
    return aiJson({ ...(await auditPage(query)), actions: AI_AUDIT_ACTIONS })
  } catch (err) {
    console.error('AI admin audit failed:', err?.message)
    return aiError(500, 'לא הצלחנו לטעון את היומן')
  }
}
