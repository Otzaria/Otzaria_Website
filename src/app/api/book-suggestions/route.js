import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import connectDB from '@/lib/db'
import { allowLinkCheck, LINK_RATE_LIMIT_MESSAGE } from '@/lib/bookSuggestions/linkRateLimit'
import { countUnseenSuggestions, createSuggestion, listMySuggestions } from '@/lib/bookSuggestions/server'
import { readJsonBody } from '@/lib/tzuratHadaf/requestBody'

// הצעות לספרים חדשים — צד המשתמש. POST: שליחת הצעה (הטופס ב-/library/books). GET: ההצעות של המשתמש עצמו.
// תלוי במשתמש — private/no-store. code בתשובת שגיאה — השדה השגוי בטופס.
export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const fail = (status, error, code) => NextResponse.json({ success: false, error, code }, { status, headers: NO_STORE })

export async function POST(request) {
  try {
    const session = await getServerSession(authOptions)
    const userId = session?.user?._id || session?.user?.id
    if (!userId) return fail(401, 'יש להתחבר כדי להציע ספר')
    const { body, tooBig } = await readJsonBody(request, 24 * 1024)
    if (tooBig) return fail(413, 'הבקשה גדולה מדי')
    if (!body || typeof body !== 'object') return fail(400, 'בקשה לא תקינה')
    if (!allowLinkCheck(userId)) return fail(429, LINK_RATE_LIMIT_MESSAGE)
    await connectDB()
    const result = await createSuggestion(session.user, body)
    if (!result.ok) return fail(result.status, result.error, result.field)
    return NextResponse.json({ success: true, suggestion: result.suggestion }, { status: 201, headers: NO_STORE })
  } catch (error) {
    console.error('book-suggestions POST failed:', error)
    return fail(500, 'אירעה שגיאה בשליחת ההצעה. נסה שוב.')
  }
}

export async function GET(request) {
  try {
    const session = await getServerSession(authOptions)
    if (!(session?.user?._id || session?.user?.id)) return fail(401, 'יש להתחבר')
    const params = new URL(request.url).searchParams
    await connectDB()
    if (params.get('summary') === '1') {
      const unseenCount = await countUnseenSuggestions(session.user)
      return NextResponse.json({ success: true, unseenCount }, { headers: NO_STORE })
    }
    const { ok, ...result } = await listMySuggestions(session.user, params.get('before'))
    if (!ok) return fail(result.status, result.error)
    return NextResponse.json({ success: true, ...result }, { headers: NO_STORE })
  } catch (error) {
    console.error('book-suggestions GET failed:', error)
    return fail(500, 'אירעה שגיאה בטעינת ההצעות')
  }
}
