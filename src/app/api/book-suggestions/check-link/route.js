import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import { allowLinkCheck, LINK_RATE_LIMIT_MESSAGE } from '@/lib/bookSuggestions/linkRateLimit'
import { checkLink } from '@/lib/bookSuggestions/linkCheck'
import { readJsonBody } from '@/lib/tzuratHadaf/requestBody'

// POST /api/book-suggestions/check-link { link } — האם הקישור קיים, בזמן מילוי הטופס (השליחה עצמה בודקת שוב).
// השרת פונה לכתובת שהמשתמש כתב: רק למחוברים, במגבלת קצב, רק לכתובות ציבוריות, ורק התוצאה מוחזרת (linkCheck.js).
export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const fail = (status, error) => NextResponse.json({ success: false, error }, { status, headers: NO_STORE })

export async function POST(request) {
  try {
    const session = await getServerSession(authOptions)
    const userId = session?.user?._id || session?.user?.id
    if (!userId) return fail(401, 'יש להתחבר')
    if (!allowLinkCheck(userId)) return fail(429, LINK_RATE_LIMIT_MESSAGE)
    const { body, tooBig } = await readJsonBody(request, 24 * 1024)
    if (tooBig) return fail(413, 'הבקשה גדולה מדי')
    const result = await checkLink(body?.link)
    return NextResponse.json({ success: true, status: result.status, message: result.error }, { headers: NO_STORE })
  } catch (error) {
    console.error('book-suggestions check-link failed:', error)
    return fail(500, 'לא הצלחנו לבדוק את הקישור')
  }
}
