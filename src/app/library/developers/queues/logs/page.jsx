// לוגים ואבחון — מפתח ומנהל כללי בלבד (התפקיד מה-DB). אין כאן עותק של הלוגים: הסבר איפה הם נמצאים באתר,
// ורשימת הדיווחים האחרונים עם קבצי אבחון, כל אחד עם קישור למסך הדיווח הקיים בניהול (הורדה, תצוגת אבחון,
// ופנייה למדווח דרך המנגנון הקיים). בלי פרטי הקשר של המדווח.
import Link from 'next/link'
import NoAccess from '@/components/admin/list/NoAccess'
import Card from '@/components/ui/Card'
import EmptyState from '@/components/ui/EmptyState'
import { cx } from '@/components/ui/cx'
import { FOCUS_RING } from '@/components/ui/focusRing'
import LogReports from '@/components/developers/LogReports'
import { APP_REPORTS_ADMIN, listDevhubLogReports } from '@/lib/devhub/logsQueue'
import { devhubDeveloperUser, devhubGithubContext } from '@/lib/devhub/serverContext'
import { visibleOrgRepos } from '@/lib/devhub/visibility'
import { GithubNotConfigured } from '@/components/developers/GithubStates'
import { DEVELOPER_ONLY_TEXT, devhubPageTitle } from '@/lib/devhub/sections'

export const metadata = { title: devhubPageTitle('logs') }

// קו תחתון קבוע: קישור בתוך פסקה חייב להיות מזוהה לא רק לפי הצבע (axe link-in-text-block)
const linkClass = cx('inline-flex min-h-[24px] items-center rounded text-primary underline underline-offset-2', FOCUS_RING)

export default async function DevelopersLogsPage() {
  const ctx = await devhubGithubContext()
  if (!(await devhubDeveloperUser(ctx.session))) return <NoAccess description={DEVELOPER_ONLY_TEXT} />
  if (!ctx.configured) return <GithubNotConfigured section="לוגים ואבחון" />
  let data = null
  try {
    data = await listDevhubLogReports({ allowedRepos: (await visibleOrgRepos({ github: ctx.github, access: ctx.access, org: ctx.config.org })).map((r) => ctx.config.org + '/' + r.name) })
  } catch (error) {
    console.error('Developer hub: log reports failed:', error?.message)
  }
  return (
    <div className="flex flex-col gap-5">
      <Card padding="md" className="flex flex-col gap-2 text-body-md">
        <h2 className="text-title-md text-on-surface">איפה הלוגים</h2>
        <p>
          הלוגים, קובצי האבחון וקובצי הקריסה שמצורפים לדיווחים מהתוכנה נשמרים באתר בלבד (לא ב-GitHub), במסך הדיווח
          ב<Link href={APP_REPORTS_ADMIN} prefetch={false} className={linkClass}>ניהול דיווחי התוכנה</Link>: שם אפשר להוריד אותם ולצפות באבחון.
        </p>
        <p>
          פנייה למדווח — רק דרך &quot;שלח הודעה למדווח&quot; במסך הדיווח. התשובה נקלטת שם ומתווספת ל-issue. כתובת המייל של
          המדווח לא מוצגת באזור המפתחים, ובמסך הדיווח היא גלויה למנהל כללי בלבד.
        </p>
      </Card>
      {data
        ? <LogReports rows={data.rows} total={data.total} />
        : <EmptyState icon="sync_problem" title="טעינת הדיווחים נכשלה" description="נסו שוב בעוד רגע." role="alert" />}
    </div>
  )
}
