// שלבי ההמשך של הטעינה המדורגת ב"כל האיסויים" / "כל ה-PR" (POST /api/developers/hub/more): עוד עמודים של מאגרים שנטענו חלקית,
// ומצב ה-CI של PR מקושרים. מאחורי DEVELOPER_HUB (כבוי = 404), רק למחובר, מקור מהאתר בלבד (CSRF), קריאה בלבד; ההרשאה למאגרים
// נבדקת מחדש בשרת בכל בקשה. כל הלוגיקה ב-src/lib/devhub/hub/moreRoute.js.
import catalog from '@/data/developers/catalog.json'
import { checkSameOrigin, readJson } from '@/lib/corrections/http'
import { isDevhubEnabled } from '@/lib/devhub/flags'
import { loadHubMore } from '@/lib/devhub/hub/loader'
import { handleHubMore } from '@/lib/devhub/hub/moreRoute'
import { devhubGithubContext } from '@/lib/devhub/serverContext'

export const dynamic = 'force-dynamic'

export async function POST(request) {
  let body = null
  try {
    body = await readJson(request, 32 * 1024)
  } catch {
    body = null
  }
  const { status, body: out, headers } = await handleHubMore(
    { body, originOk: checkSameOrigin(request).ok },
    { enabled: isDevhubEnabled, getContext: devhubGithubContext, loadMore: loadHubMore, catalogRepos: catalog.repos },
  )
  return Response.json(out, { status, headers })
}
