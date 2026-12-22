// GET /api/ai/usage — מצב המכסות של המשתמש המחובר (אחוזים; למנהל כללי גם בדולרים).
// תלוי-זהות — לעולם לא במטמון משותף. החוזה: docs/ai-chat/API.md (Quota).
import { aiJson, requireAiAccess } from '@/lib/ai/access'
import { getAiSettings } from '@/lib/ai/settings'
import { getUserQuota } from '@/lib/ai/usageStore'
import { clientQuota } from '@/lib/ai/clientQuota'
import { serverError } from '@/lib/ai/routeUtils'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET() {
  const auth = await requireAiAccess()
  if (!auth.ok) return auth.response
  try {
    const settings = await getAiSettings()
    const now = new Date()
    const status = await getUserQuota(auth.user.id, settings, now)
    return aiJson({ quota: clientQuota(status, { isAdmin: auth.user.isAdmin, now }) })
  } catch (err) {
    return serverError('usage', err)
  }
}
