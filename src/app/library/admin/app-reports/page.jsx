// דיווחי תקלות — מנהל כללי ומפתח (ה-proxy חוסם את השאר ומפנה מפתח לכאן מהלוח; נקודות הקצה בודקות בעצמן).
// המסך עצמו — components/admin/appReports/AppReportsScreen.
import AppReportsScreen from '@/components/admin/appReports/AppReportsScreen'
import { adminPageTitle } from '@/lib/adminPageTitles'

export const metadata = { title: adminPageTitle('app-reports') }

export default function AppReportsPage() {
  return <AppReportsScreen />
}
