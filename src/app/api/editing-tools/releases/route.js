import { NextResponse } from 'next/server'
import { cached } from '@/lib/api-cache'
import { getEditingToolReleases, EDITING_TOOLS } from '@/lib/editingToolReleases'
import { RELEASE_CACHE_CONTROL } from '@/lib/githubReleases'

// גרסה ותאריך עדכון לכלים שבדף "כלי עריכה". נתון ציבורי לגמרי (לא תלוי משתמש),
// ומשתנה רק כשיוצאת גרסה חדשה של כלי — לכן כל כלי נשמר בזיכרון התהליך כרבע שעה.
// כשל אינו נשמר במטמון (api-cache), כך שכלי שלא נטען ינסה שוב בבקשה הבאה.
export const dynamic = 'force-dynamic'

const CACHE_TTL_MS = 15 * 60_000

const cachePerTool = (key, produce) => cached(`editing-tools-release:${key}`, CACHE_TTL_MS, produce)

export async function GET() {
  try {
    const tools = await getEditingToolReleases(EDITING_TOOLS, { cache: cachePerTool })
    // תשובה חלקית לא נשמרת בדפדפן/CDN, כדי שהכלי החסר יופיע ברענון הבא
    const complete = Object.values(tools).every(Boolean)
    return NextResponse.json({ tools }, { headers: { 'Cache-Control': complete ? RELEASE_CACHE_CONTROL : 'no-store' } })
  } catch (error) {
    console.error('Error fetching editing tool releases:', error)
    return NextResponse.json({ error: 'Failed to fetch releases' }, { status: 502 })
  }
}
