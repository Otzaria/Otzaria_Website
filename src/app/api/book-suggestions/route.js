import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import connectDB from '@/lib/db'
import { createSuggestion, listMySuggestions } from '@/lib/bookSuggestions/server'

// הצעות לספרים חדשים — צד המשתמש. POST: שליחת הצעה (הטופס ב-/library/books). GET: ההצעות של המשתמש עצמו.
// תלוי במשתמש — private/no-store. code בתשובת שגיאה — השדה השגוי בטופס.
export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const fail = (status, error, code) => NextResponse.json({ success: false, error, code }, { status, headers: NO_STORE })

export async function POST(request) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user) return fail(401, 'יש להתחבר כדי להציע ספר')
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') return fail(400, 'בקשה לא תקינה')
    await connectDB()
    const result = await createSuggestion(session.user, body)
    if (!result.ok) return fail(result.status, result.error, result.field)
    return NextResponse.json({ success: true, suggestion: result.suggestion }, { status: 201, headers: NO_STORE })
  } catch (error) {
    console.error('book-suggestions POST failed:', error)
    return fail(500, 'אירעה שגיאה בשליחת ההצעה. נסה שוב.')
  }
}

export async function GET() {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user) return fail(401, 'יש להתחבר')
    await connectDB()
    const { suggestions, asOf } = await listMySuggestions(session.user)
    return NextResponse.json({ success: true, suggestions, asOf }, { headers: NO_STORE })
  } catch (error) {
    console.error('book-suggestions GET failed:', error)
    return fail(500, 'אירעה שגיאה בטעינת ההצעות')
  }
}
