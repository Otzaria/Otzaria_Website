/**
 * סטטיסטיקת השימוש ב-AI — מנהל כללי בלבד.
 * GET ?period=7d|30d|month|all → { period, from, granularity, totals, byUser, byModel, series, month }
 * הכול מאגרגציה ב-Mongo (src/lib/ai/adminStats.js בונה את הצינור); העלויות — הערכה לפי המחירון.
 */
import { requireAiAdmin, aiJson, aiError } from '@/lib/ai/access'
import { parsePeriod } from '@/lib/ai/adminStats'
import { usageStats } from '@/lib/ai/adminStore'

export const dynamic = 'force-dynamic'

export async function GET(request) {
  const gate = await requireAiAdmin()
  if (!gate.ok) return gate.response
  try {
    const now = new Date()
    const period = parsePeriod(new URL(request.url).searchParams.get('period'), now)
    return aiJson(await usageStats(period, now))
  } catch (err) {
    console.error('AI admin stats failed:', err?.message)
    return aiError(500, 'לא הצלחנו לטעון את הסטטיסטיקה')
  }
}
