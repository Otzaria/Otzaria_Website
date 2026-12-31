// "הצעות ספרים" בניהול — ספרים שמשתמשים הציעו מדף הספרים. למנהל כללי ולמנהל ספרים (כמו ה-API: hasBooksAccess).
// Suspense — המסך קורא את הכתובת (useSearchParams).
import { Suspense } from 'react'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import { hasBooksAccess } from '@/lib/roles'
import NoAccess from '@/components/admin/list/NoAccess'
import BookSuggestionsScreen from '@/components/admin/bookSuggestions/BookSuggestionsScreen'
import { BookSuggestionsScreenSkeleton } from '@/components/admin/bookSuggestions/BookSuggestionsSkeleton'
import { adminPageTitle } from '@/lib/adminPageTitles'

export const metadata = { title: adminPageTitle('book-suggestions') }

export default async function AdminBookSuggestionsPage() {
  const session = await getServerSession(authOptions)
  if (!hasBooksAccess(session?.user)) {
    return <NoAccess description="המסך פתוח למנהל כללי ולמנהל ספרים. אם אתה אמור לראות אותו, פנה למנהל האתר." />
  }
  return (
    <Suspense fallback={<BookSuggestionsScreenSkeleton />}>
      <BookSuggestionsScreen />
    </Suspense>
  )
}
