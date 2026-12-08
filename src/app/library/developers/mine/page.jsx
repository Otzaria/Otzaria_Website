// "שלי": המשימות שמשויכות לצופה, ה-PR שפתח וה-PR שממתינים לסקירה שלו — לפי חשבון ה-GitHub המקושר.
// תלוי ב-PR #324 (קישור חשבון GitHub): עד שימוזג, identity.js מחזיר null והדף מציג הסבר בלבד, בלי פנייה ל-GitHub.
import EmptyState from '@/components/ui/EmptyState'
import Notice from '@/components/ui/Notice'
import { GithubLoadError, GithubNotConfigured, VisibilityNote } from '@/components/developers/GithubStates'
import PrList from '@/components/developers/PrList'
import TaskList from '@/components/developers/TaskList'
import catalog from '@/data/developers/catalog.json'
import { repoAreas, repoHebrewNames } from '@/lib/devhub/catalog'
import { describeGithubError, githubErrorInfo } from '@/lib/devhub/githubErrors'
import { GITHUB_IDENTITY_AVAILABLE } from '@/lib/devhub/identity'
import { fetchMyPrs, fetchMyTasks } from '@/lib/devhub/mine'
import { devhubGithubContext } from '@/lib/devhub/serverContext'

const SECTION = 'המשימות וה-PR שלי'

function LoadWarning({ error, section }) {
  const { title, description } = describeGithubError(githubErrorInfo(error), section)
  return <Notice tone="warning" role={null}>{title}. {description}</Notice>
}

export default async function DevelopersMinePage() {
  const ctx = await devhubGithubContext()
  if (!ctx.configured) return <GithubNotConfigured section={SECTION} />
  if (!ctx.identity) {
    return (
      <EmptyState
        icon="link_off"
        title="אין חשבון GitHub מקושר"
        description={GITHUB_IDENTITY_AVAILABLE
          ? 'כדי לראות כאן את המשימות וה-PR שלך, קשרו חשבון GitHub באזור האישי.'
          : 'קישור חשבון GitHub לאתר עדיין אינו זמין. כשיתווסף, יופיעו כאן המשימות שמשויכות אליך וה-PR שלך.'}
      />
    )
  }
  const areas = repoAreas(catalog.repos)
  const args = { github: ctx.github, access: ctx.access, org: ctx.config.org, login: ctx.identity.login, repoAreas: areas }
  const [tasks, prs] = await Promise.allSettled([fetchMyTasks(args), fetchMyPrs(args)])
  if (tasks.status === 'rejected' && prs.status === 'rejected') {
    console.error('Developer hub: mine failed:', tasks.reason?.message, prs.reason?.message)
    return <GithubLoadError section={SECTION} error={githubErrorInfo(tasks.reason)} />
  }
  const names = repoHebrewNames(catalog.repos)
  const withArea = (rows) => rows.map((r) => ({ ...r, area: areas[r.repo] || null }))
  return (
    <div className="flex flex-col gap-8">
      <VisibilityNote login={ctx.identity.login} />
      <section className="flex flex-col gap-3" aria-label="המשימות שלי">
        <h2 className="text-title-lg text-on-surface">המשימות שלי</h2>
        {tasks.status === 'fulfilled'
          ? <>
              {tasks.value.metaFailed && <Notice tone="warning" role={null}>לא הצלחנו לקרוא את לוח העבודה (תחום, עדיפות, מצב); התחום מוצג לפי המאגר.</Notice>}
              <TaskList tasks={tasks.value.tasks} truncated={tasks.value.truncated} names={names} emptyText="אין משימות פתוחות שמשויכות אליך." searchLabel="חיפוש במשימות שלי" />
            </>
          : <LoadWarning error={tasks.reason} section="המשימות שלי" />}
      </section>
      {prs.status === 'fulfilled' ? (
        <>
          {prs.value.truncated && <Notice tone="warning" role={null}>מוצגים רק 50 ה-PR הראשונים בכל רשימה.</Notice>}
          <PrList title="ה-PR שלי" rows={withArea(prs.value.authored)} names={names} empty="אין PR פתוחים שפתחת." />
          <PrList title="ממתינים לסקירה שלי" rows={withArea(prs.value.reviewing)} names={names} empty="אין PR שממתינים לסקירה שלך." />
        </>
      ) : <LoadWarning error={prs.reason} section="ה-PR שלי" />}
    </div>
  )
}
