import { NextResponse, after } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import connectDB from '@/lib/db'
import { hasBooksAccess } from '@/lib/roles'
import { decideSuggestion } from '@/lib/bookSuggestions/server'
import { sendBookSuggestionReply } from '@/lib/emailService'

// PATCH /api/admin/book-suggestions/[id] { action: approve | reject | reply | reopen, reply? }
// מציע שביקש — מקבל את התשובה גם במייל, אחרי שהתגובה למנהל נשלחה (תקלה במייל לא מכשילה את ההכרעה).
export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const fail = (status, error) => NextResponse.json({ success: false, error }, { status, headers: NO_STORE })

export async function PATCH(request, { params }) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user) return fail(401, 'יש להתחבר כדי לבצע פעולה זו')
    if (!hasBooksAccess(session.user)) return fail(403, 'אין הרשאה לבצע פעולה זו')
    const { id } = await params
    const body = await request.json().catch(() => null)
    await connectDB()
    const result = await decideSuggestion(session.user, id, body)
    if (!result.ok) return fail(result.status, result.error)
    if (result.mail) after(() => sendBookSuggestionReply(result.mail))
    return NextResponse.json({ success: true, suggestion: result.suggestion }, { headers: NO_STORE })
  } catch (error) {
    console.error('admin book-suggestions PATCH failed:', error)
    return fail(500, 'אירעה שגיאה בשמירה')
  }
}
