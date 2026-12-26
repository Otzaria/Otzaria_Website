/**
 * העלות בפועל מ-Anthropic מתחילת החודש (Usage & Cost Analytics API, במפתח ה-Admin) — מנהל כללי בלבד.
 * GET ?refresh=1 → { configured: false } | { configured: true, ok: true, startingAt, dataRefreshedAt, fetchedAt, totalUsd, byModel }
 *                | { configured: true, ok: false, error }
 * הנתונים של כל הארגון ב-Anthropic (לא רק של האתר), בפיגור של עד 24 שעות; נשמרים בזיכרון ל-10 דקות.
 * המספרים העיקריים במסך הם ההערכות הפנימיות (stats) — זה רק להשוואה.
 */
import { requireAiAdmin, aiJson, aiError } from '@/lib/ai/access'
import { platformCost } from '@/lib/ai/adminStore'

export const dynamic = 'force-dynamic'

export async function GET(request) {
  const gate = await requireAiAdmin()
  if (!gate.ok) return gate.response
  try {
    const force = new URL(request.url).searchParams.get('refresh') === '1'
    return aiJson(await platformCost({ force }))
  } catch (err) {
    console.error('AI admin platform-cost failed:', err?.message)
    return aiError(500, 'לא הצלחנו לטעון את העלות בפועל')
  }
}
