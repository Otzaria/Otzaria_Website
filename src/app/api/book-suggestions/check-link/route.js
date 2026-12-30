import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import { checkRateLimit } from '@/lib/rate-limit'
import { checkLink } from '@/lib/bookSuggestions/linkCheck'

// POST /api/book-suggestions/check-link { link } — האם הקישור קיים, בזמן מילוי הטופס (השליחה עצמה בודקת שוב).
// השרת פונה לכתובת שהמשתמש כתב: רק למחוברים, במגבלת קצב, רק לכתובות ציבוריות, ורק התוצאה מוחזרת (linkCheck.js).
export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const CHECKS_PER_MINUTE = 10
const fail = (status, error) => NextResponse.json({ success: false, error }, { status, headers: NO_STORE })

export async function POST(request) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user) return fail(401, 'יש להתחבר')
    const userId = String(session.user._id || session.user.id)
    if (!checkRateLimit(userId, 'book-suggestion-link', CHECKS_PER_MINUTE, 'minute')) return fail(429, 'יותר מדי בדיקות ברצף. נסה שוב בעוד דקה.')
    const body = await request.json().catch(() => null)
    const result = await checkLink(body?.link)
    return NextResponse.json({ success: true, status: result.status, message: result.error }, { headers: NO_STORE })
  } catch (error) {
    console.error('book-suggestions check-link failed:', error)
    return fail(500, 'לא הצלחנו לבדוק את הקישור')
  }
}
