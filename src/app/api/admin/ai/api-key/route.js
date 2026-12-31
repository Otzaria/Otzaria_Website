/**
 * מפתחות Anthropic של מערכת ה-AI — מנהל כללי בלבד.
 * PUT { field: 'api'|'admin', value } — שמירה/החלפה (מוצפן ב-DB), או מחיקה כש-value ריק.
 * מפתח שמוגדר במשתנה סביבה (ANTHROPIC_API_KEY / ANTHROPIC_ADMIN_API_KEY) — 409 עם הסבר: לא נערך במסך.
 *
 * המפתח לא חוזר בתשובה, לא נכתב ללוג ולא ליומן: ביומן — רק השדה והרמז ("…1234").
 */
import { requireAiAdmin, aiJson, aiError } from '@/lib/ai/access'
import { getAiSettings, saveApiKey } from '@/lib/ai/settings'
import { secretHint } from '@/lib/ai/secrets'
import { logAiAction } from '@/lib/ai/audit'
import { validateKeyRequest } from '@/lib/ai/adminProvider'
import { adminSettingsView, keySources } from '@/lib/ai/adminStore'

export const dynamic = 'force-dynamic'

export async function PUT(request) {
  const gate = await requireAiAdmin()
  if (!gate.ok) return gate.response
  const body = await request.json().catch(() => undefined)
  try {
    const settings = await getAiSettings()
    const v = validateKeyRequest(body, keySources(settings))
    if (!v.ok) return aiError(v.status, v.error)
    try {
      await saveApiKey({ field: v.field, value: v.value, userName: gate.user.name })
    } catch (err) {
      // encryptSecret זורק כשאין מפתח הצפנה בשרת (AI_SECRETS_KEY / NEXTAUTH_SECRET) — ההודעה שלו בעברית ובלי המפתח
      console.error('AI admin api-key: save failed:', v.field, err?.message)
      return aiError(500, 'לא הצלחנו לשמור את המפתח. ודאו שמוגדר בשרת מפתח הצפנה (AI_SECRETS_KEY).')
    }
    await logAiAction(gate.user, 'settings.provider', { details: { field: v.field, cleared: v.clear, hint: v.clear ? null : secretHint(v.value) } })
    return aiJson({ settings: adminSettingsView(await getAiSettings()) })
  } catch (err) {
    console.error('AI admin api-key PUT failed:', err?.message)
    return aiError(500, 'לא הצלחנו לעדכן את המפתח')
  }
}
