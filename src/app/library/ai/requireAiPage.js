import { getServerSession } from 'next-auth'
import { redirect } from 'next/navigation'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import { hasAiChatAccess } from '@/lib/roles'

/**
 * שער ההרשאה של דפי צ'אט ה-AI (בשרת): בלי session — להתחברות (וחזרה לכאן); בלי הרשאה (לא מנהל כללי
 * ולא מפתח — hasAiChatAccess) — לדף "אין הרשאה". הראוטים עצמם אוכפים את אותה הרשאה (requireAiAccess).
 * @param {string} path  הכתובת לחזרה אחרי ההתחברות
 */
export async function requireAiPage(path) {
  const session = await getServerSession(authOptions)
  if (!session?.user) redirect(`/auth/login?callbackUrl=${encodeURIComponent(path)}`)
  if (!hasAiChatAccess(session.user)) redirect('/library/unauthorized')
  return session
}
