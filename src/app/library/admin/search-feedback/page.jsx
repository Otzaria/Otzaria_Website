// משוב חיפוש — מנהל כללי ומאמן מודלים (ה-proxy כבר חוסם את השאר; נקודות הקצה בודקות hasSearchFeedbackAccess).
// המסך עצמו — components/admin/searchFeedback/SearchFeedbackScreen.
import SearchFeedbackScreen from '@/components/admin/searchFeedback/SearchFeedbackScreen'
import { adminPageTitle } from '@/lib/adminPageTitles'

export const metadata = { title: adminPageTitle('search-feedback') }

export default function SearchFeedbackPage() {
  return <SearchFeedbackScreen />
}
