// דיווחים מהתוכנה לטיפול — מפתח ומנהל כללי בלבד (התפקיד נבדק מול ה-DB). אותם נתונים כמו מסך הניהול
// (/library/admin/app-reports), עם קישור אליו לכל דיווח; בלי פרטי הקשר של המדווח.
import NoAccess from '@/components/admin/list/NoAccess'
import EmptyState from '@/components/ui/EmptyState'
import Notice from '@/components/ui/Notice'
import TriageQueue from '@/components/developers/TriageQueue'
import { listDevhubTriageQueue } from '@/lib/devhub/triageQueue'
import { devhubDeveloperUser, devhubSession } from '@/lib/devhub/serverContext'
import { DEVELOPER_ONLY_TEXT } from '@/lib/devhub/sections'

export default async function DevelopersTriagePage() {
  const session = await devhubSession()
  if (!(await devhubDeveloperUser(session))) return <NoAccess description={DEVELOPER_ONLY_TEXT} />
  let queue
  try {
    queue = await listDevhubTriageQueue()
  } catch (error) {
    console.error('Developer hub: triage queue failed:', error?.message)
    return <EmptyState icon="sync_problem" title="טעינת הדיווחים נכשלה" description="נסו שוב בעוד רגע." role="alert" />
  }
  return (
    <div className="flex flex-col gap-5">
      <Notice tone="info" role={null}>
        דיווחים שעוד לא נפתח להם issue ב-GitHub, או שהבדיקה האוטומטית עיכבה. הטיפול עצמו — במסך הדיווח בניהול (קישור בכל שורה).
      </Notice>
      <TriageQueue rows={queue.rows} total={queue.total} />
    </div>
  )
}
