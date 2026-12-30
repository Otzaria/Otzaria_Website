// דיווחים מהתוכנה לטיפול — מפתח ומנהל כללי בלבד (התפקיד נבדק מול ה-DB). אותם נתונים כמו מסך הניהול
// (/library/admin/app-reports), עם קישור אליו לכל דיווח; בלי פרטי הקשר של המדווח.
import NoAccess from '@/components/admin/list/NoAccess'
import EmptyState from '@/components/ui/EmptyState'
import Notice from '@/components/ui/Notice'
import TriageQueue from '@/components/developers/TriageQueue'
import { listDevhubTriageQueue } from '@/lib/devhub/triageQueue'
import { devhubDeveloperUser, devhubGithubContext } from '@/lib/devhub/serverContext'
import { visibleOrgRepos } from '@/lib/devhub/visibility'
import { GithubNotConfigured } from '@/components/developers/GithubStates'
import { DEVELOPER_ONLY_TEXT, devhubPageTitle } from '@/lib/devhub/sections'

export const metadata = { title: devhubPageTitle('triage') }

export default async function DevelopersTriagePage() {
  const ctx = await devhubGithubContext()
  if (!(await devhubDeveloperUser(ctx.session))) return <NoAccess description={DEVELOPER_ONLY_TEXT} />
  if (!ctx.configured) return <GithubNotConfigured section="דיווחים לטיפול" />
  let queue
  try {
    queue = await listDevhubTriageQueue({ allowedRepos: (await visibleOrgRepos({ github: ctx.github, access: ctx.access, org: ctx.config.org })).map((r) => ctx.config.org + '/' + r.name) })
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
