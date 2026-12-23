// פרטי פריט (issue / PR) לחלונית הפרטים של "כל האיסויים" / "כל ה-PR": GET /api/developers/hub/item?kind=issue|pr&repo=&number=
// נטען עצלות רק כשפותחים פריט. מאחורי DEVELOPER_HUB (כבוי = 404), רק למחובר, קריאה בלבד; ההרשאה למאגר נבדקת בשרת.
// כל הלוגיקה ב-src/lib/devhub/hub/itemRoute.js.
import { isDevhubEnabled } from '@/lib/devhub/flags'
import { handleHubItem } from '@/lib/devhub/hub/itemRoute'
import { devhubGithubContext } from '@/lib/devhub/serverContext'

export const dynamic = 'force-dynamic'

export async function GET(request) {
  const { status, body, headers } = await handleHubItem({ searchParams: new URL(request.url).searchParams }, { enabled: isDevhubEnabled, getContext: devhubGithubContext })
  return Response.json(body, { status, headers })
}
