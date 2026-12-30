// עמוד דיווח תקלה — אותן הרשאות כמו הרשימה. המסך עצמו — components/admin/appReports/AppReportScreen.
// key={reportId}: מעבר לדיווח אחר ("דיווחים נוספים באותו כרטיס") מרכיב את המסך מחדש — בלי נתונים או שגיאה קודמים.
import AppReportScreen from '@/components/admin/appReports/AppReportScreen'
import { libraryTitle } from '@/lib/pageTitle'

export const metadata = { title: libraryTitle('דיווח תקלה', 'ניהול') }

export default async function AppReportPage({ params }) {
  const { reportId } = await params
  return <AppReportScreen key={reportId} reportId={reportId} />
}
