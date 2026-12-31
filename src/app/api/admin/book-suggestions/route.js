import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import connectDB from '@/lib/db'
import { hasBooksAccess } from '@/lib/roles'
import { listAdminSuggestions } from '@/lib/bookSuggestions/server'

// GET /api/admin/book-suggestions?status=&page= — הצעות לספרים חדשים, למנהל כללי ולמנהל ספרים (hasBooksAccess).
export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const fail = (status, error) => NextResponse.json({ success: false, error }, { status, headers: NO_STORE })

export async function GET(request) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user) return fail(401, 'יש להתחבר כדי לבצע פעולה זו')
    if (!hasBooksAccess(session.user)) return fail(403, 'אין הרשאה לבצע פעולה זו')
    await connectDB()
    const { ok, ...result } = await listAdminSuggestions(new URL(request.url).searchParams)
    if (!ok) return fail(result.status, result.error)
    return NextResponse.json({ success: true, ...result }, { headers: NO_STORE })
  } catch (error) {
    console.error('admin book-suggestions GET failed:', error)
    return fail(500, 'אירעה שגיאה בטעינת ההצעות')
  }
}
