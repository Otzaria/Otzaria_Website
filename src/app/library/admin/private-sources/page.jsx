// מקורות פרטיים — מנהל כללי בלבד (ה-proxy חוסם את השאר; נקודות הקצה בודקות בעצמן).
// המסך עצמו — components/admin/privateSources/PrivateSourcesScreen.
import PrivateSourcesScreen from '@/components/admin/privateSources/PrivateSourcesScreen'
import { adminPageTitle } from '@/lib/adminPageTitles'

export const metadata = { title: adminPageTitle('private-sources') }

export default function PrivateSourcesPage() {
  return <PrivateSourcesScreen />
}
