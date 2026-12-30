import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import connectDB from '@/lib/db'
import { markSuggestionsSeen } from '@/lib/bookSuggestions/server'

// POST /api/book-suggestions/seen { asOf } — המשתמש ראה את תשובות המנהלים שהיו עד asOf (הערך מ-GET של הרשימה).
export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const fail = (status, error) => NextResponse.json({ success: false, error }, { status, headers: NO_STORE })

export async function POST(request) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user) return fail(401, 'יש להתחבר')
    const body = await request.json().catch(() => null)
    await connectDB()
    const result = await markSuggestionsSeen(session.user, body?.asOf)
    if (!result.ok) return fail(result.status, result.error)
    return NextResponse.json({ success: true }, { headers: NO_STORE })
  } catch (error) {
    console.error('book-suggestions seen failed:', error)
    return fail(500, 'אירעה שגיאה')
  }
}
