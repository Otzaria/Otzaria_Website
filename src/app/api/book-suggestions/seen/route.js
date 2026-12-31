import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import connectDB from '@/lib/db'
import { markSuggestionsSeen } from '@/lib/bookSuggestions/server'
import { readJsonBody } from '@/lib/tzuratHadaf/requestBody'

// POST /api/book-suggestions/seen { suggestions } — סימון הגרסאות המסוימות שהוצגו למציע.
export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const fail = (status, error) => NextResponse.json({ success: false, error }, { status, headers: NO_STORE })

export async function POST(request) {
  try {
    const session = await getServerSession(authOptions)
    if (!(session?.user?._id || session?.user?.id)) return fail(401, 'יש להתחבר')
    const { body, tooBig } = await readJsonBody(request, 24 * 1024)
    if (tooBig) return fail(413, 'הבקשה גדולה מדי')
    await connectDB()
    const result = await markSuggestionsSeen(session.user, body?.suggestions)
    if (!result.ok) return fail(result.status, result.error)
    return NextResponse.json({ success: true }, { headers: NO_STORE })
  } catch (error) {
    console.error('book-suggestions seen failed:', error)
    return fail(500, 'אירעה שגיאה')
  }
}
