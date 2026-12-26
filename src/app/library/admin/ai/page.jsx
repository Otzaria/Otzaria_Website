// ניהול ה-AI (/library/admin/ai) — מנהל כללי בלבד. ה-proxy כבר חוסם את שאר תפקידי הניהול (adminRouteAccess.js);
// כאן שכבה שנייה בצד השרת לפני שמרנדרים את המסך, וכל נקודות הקצה (/api/admin/ai/**) בודקות שוב מול ה-DB
// (requireAiAdmin). העמוד עצמו לא מעביר שום נתון: המסך טוען הכול בדפדפן, בבקשות no-store — הנתונים תלויי-הרשאה.
// ?tab= — הלשונית הפותחת (overview, users, models, provider, repos, general, audit).
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import { isAdmin } from '@/lib/roles'
import { adminScreenTitle } from '@/lib/adminNav'
import NoAccess from '@/components/admin/list/NoAccess'
import AiAdminScreen from '@/components/admin/ai/AiAdminScreen'

export const dynamic = 'force-dynamic'

export const metadata = { title: adminScreenTitle('ai-admin') }

export default async function AiAdminPage({ searchParams }) {
  const session = await getServerSession(authOptions)
  if (!isAdmin(session?.user)) return <NoAccess description="ניהול ה-AI פתוח למנהלים כלליים בלבד." />
  const params = await searchParams
  const tab = typeof params?.tab === 'string' ? params.tab : undefined
  return <AiAdminScreen initialTab={tab} />
}
