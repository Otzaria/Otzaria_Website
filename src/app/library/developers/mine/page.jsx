// "שלי": המשימות שמשויכות לצופה, ה-PR שפתח וה-PR שממתינים לסקירה שלו — לפי חשבון ה-GitHub המקושר.
// תלוי ב-PR #324 (קישור חשבון GitHub): עד שימוזג, identity.js מחזיר null והדף מציג הסבר בלבד, בלי פנייה ל-GitHub.
import EmptyState from '@/components/ui/EmptyState'
import Notice from '@/components/ui/Notice'
import { GithubLoadError, GithubNotConfigured, VisibilityNote } from '@/components/developers/GithubStates'
import PrCard from '@/components/developers/PrCard'
import TaskList from '@/components/developers/TaskList'
import catalog from '@/data/developers/catalog.json'
import { repoHebrewNames } from '@/lib/devhub/catalog'
import { GITHUB_IDENTITY_AVAILABLE } from '@/lib/devhub/identity'
import { fetchMyPrs, fetchMyTasks } from '@/lib/devhub/mine'
import { devhubGithubContext } from '@/lib/devhub/serverContext'

const SECTION = 'המשימות וה-PR שלי'

function PrSection({ title, rows, names, empty }) {
  return (
    <section className="flex flex-col gap-3" aria-label={title}>
      <h2 className="text-title-lg text-on-surface">{title}</h2>
      {rows.length ? (
        <ul className="flex flex-col gap-3">{rows.map((pr) => <PrCard key={`${pr.repo}#${pr.number}`} pr={pr} names={names} />)}</ul>
      ) : <p className="text-body-md text-on-surface-variant">{empty}</p>}
    </section>
  )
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
  const args = { github: ctx.github, access: ctx.access, org: ctx.config.org, login: ctx.identity.login }
  const [tasks, prs] = await Promise.allSettled([fetchMyTasks(args), fetchMyPrs(args)])
  if (tasks.status === 'rejected' && prs.status === 'rejected') {
    console.error('Developer hub: mine failed:', tasks.reason?.message, prs.reason?.message)
    return <GithubLoadError section={SECTION} />
  }
  const names = repoHebrewNames(catalog.repos)
  return (
    <div className="flex flex-col gap-8">
      <VisibilityNote login={ctx.identity.login} />
      <section className="flex flex-col gap-3" aria-label="המשימות שלי">
        <h2 className="text-title-lg text-on-surface">המשימות שלי</h2>
        {tasks.status === 'fulfilled'
          ? <TaskList tasks={tasks.value.tasks} truncated={tasks.value.truncated} names={names} emptyText="אין משימות פתוחות שמשויכות אליך." searchLabel="חיפוש במשימות שלי" />
          : <Notice tone="warning" role={null}>טעינת המשימות מ-GitHub נכשלה.</Notice>}
      </section>
      {prs.status === 'fulfilled' ? (
        <>
          {prs.value.truncated && <Notice tone="warning" role={null}>מוצגים רק 50 ה-PR הראשונים בכל רשימה.</Notice>}
          <PrSection title="ה-PR שלי" rows={prs.value.authored} names={names} empty="אין PR פתוחים שפתחת." />
          <PrSection title="ממתינים לסקירה שלי" rows={prs.value.reviewing} names={names} empty="אין PR שממתינים לסקירה שלך." />
        </>
      ) : <Notice tone="warning" role={null}>טעינת ה-PR מ-GitHub נכשלה.</Notice>}
    </div>
  )
}
