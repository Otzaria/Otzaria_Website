// GET /api/ai/models — המודלים הפעילים לבחירה בצ'אט, וברירת המחדל בפועל. החוזה: docs/ai-chat/API.md.
import { aiJson, requireAiAccess } from '@/lib/ai/access'
import { getAiSettings, settingsDefaultModel, settingsModels } from '@/lib/ai/settings'
import { pickModel } from '@/lib/ai/models'
import { serverError } from '@/lib/ai/routeUtils'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET() {
  const auth = await requireAiAccess()
  if (!auth.ok) return auth.response
  try {
    const settings = await getAiSettings()
    const all = settingsModels(settings)
    const models = all.filter((m) => m.enabled).map((m) => ({ id: m.id, label: m.label, description: m.description || '' }))
    // ברירת המחדל בפועל: אם המודל שהוגדר כבוי — המודל שהשרת יבחר במקומו
    const defaultModel = pickModel(all, null, settingsDefaultModel(settings))?.id ?? null
    return aiJson({ models, defaultModel })
  } catch (err) {
    return serverError('models', err)
  }
}
