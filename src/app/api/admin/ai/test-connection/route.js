/**
 * בדיקת החיבור ל-Anthropic — מנהל כללי בלבד.
 * POST → { check: { ok, at, message }, settings } — שליפת מודל ברירת המחדל במפתח הנוכחי (models.retrieve);
 * התוצאה נשמרת ב-lastConnectionCheck. ההודעה בעברית (מפתח שנדחה, אין הרשאה, מודל שלא נמצא, אין חיבור...).
 */
import { requireAiAdmin, aiJson, aiError } from '@/lib/ai/access'
import { getAiSettings } from '@/lib/ai/settings'
import { adminSettingsView, runConnectionCheck } from '@/lib/ai/adminStore'

export const dynamic = 'force-dynamic'

export async function POST() {
  const gate = await requireAiAdmin()
  if (!gate.ok) return gate.response
  try {
    const check = await runConnectionCheck()
    return aiJson({ check, settings: adminSettingsView(await getAiSettings()) })
  } catch (err) {
    console.error('AI admin test-connection failed:', err?.message)
    return aiError(500, 'בדיקת החיבור נכשלה בשגיאה לא צפויה')
  }
}
