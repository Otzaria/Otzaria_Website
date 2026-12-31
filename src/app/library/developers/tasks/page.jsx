// משימות פתוחות לתרומה. שני חלקים:
//  1. משימות למתחילים עם הדרכה (src/data/developers/newcomer-tasks.json) — כל אחת נבדקת שוב מול GitHub
//     (פתוחה ובלי assignee); בלי GITHUB_DEVHUB_TOKEN — לא מוצג עד אימות הרשאות.
//  2. כל ה-issues הפתוחים בארגון עם good first issue / help wanted ובלי assignee — מ-GitHub בזמן אמת (מטמון של
//     דקה), עם תחום / עדיפות / מצב מלוח העבודה, רק במאגרים שהצופה רשאי לראות. בלי טוקן — "לא מוגדר".
import Notice from '@/components/ui/Notice'
import ExternalLink from '@/components/developers/ExternalLink'
import { GithubLoadError, GithubNotConfigured, VisibilityNote } from '@/components/developers/GithubStates'
import NewcomerTaskCard from '@/components/developers/NewcomerTaskCard'
import TaskList from '@/components/developers/TaskList'
import catalog from '@/data/developers/catalog.json'
import newcomerData from '@/data/developers/newcomer-tasks.json'
import { maintainersByRepo, repoAreas, repoHebrewNames } from '@/lib/devhub/catalog'
import { CONTRIBUTION_LABELS, fetchOpenTasks, openTasksGithubUrl } from '@/lib/devhub/githubQueries'
import { githubErrorInfo } from '@/lib/devhub/githubErrors'
import { loadNewcomerTasks } from '@/lib/devhub/newcomerTasks'
import { devhubGithubContext } from '@/lib/devhub/serverContext'
import { devhubPageTitle } from '@/lib/devhub/sections'

export const metadata = { title: devhubPageTitle('tasks') }

const SECTION = 'משימות פתוחות'

function NewcomerSection({ result, names }) {
  return (
    <section className="flex flex-col gap-3" aria-labelledby="newcomer-tasks">
      <h2 id="newcomer-tasks" className="text-title-lg text-on-surface">משימות למתחילים, עם הדרכה</h2>
      {result.live ? (
        <p className="text-body-sm text-on-surface-variant">
          כל משימה כאן נבדקה עכשיו מול GitHub: פתוחה ואין מי שעובד עליה.
          {result.hidden > 0 && ` ${result.hidden === 1 ? 'משימה אחת הוסתרה' : `${result.hidden} משימות הוסתרו`} כי נסגרו, שויכו או שלא ניתן היה לבדוק אותן.`}
        </p>
      ) : (
        <Notice tone="warning" role={null}>
          לא נבדק מול GitHub כעת (אין חיבור). משימות שלא ניתן לאמת אינן מוצגות.
        </Notice>
      )}
      {result.rows.length ? (
        <ul className="flex flex-col gap-3">{result.rows.map((t) => <NewcomerTaskCard key={`${t.repo}#${t.number}`} task={t} names={names} />)}</ul>
      ) : <p className="text-body-md text-on-surface-variant">כרגע אין משימות מודרכות פנויות. ברשימה הכללית למטה יש עוד משימות.</p>}
    </section>
  )
}

export default async function DevelopersTasksPage() {
  const ctx = await devhubGithubContext()
  const maintainers = maintainersByRepo(catalog.repos)
  const org = ctx.config.org
  // שתי הקריאות (משימות למתחילים, רשימת המשימות הכללית) רצות ברצף ולא במקביל: אחרי מגבלת קצב של GitHub אסור לשלוח בקשות נוספות עד האיפוס,
  // ובמקביל שתיהן יוצאות לפני שהראשונה מלמדת את הלקוח על המגבלה (הבדיקה "ובלי בקשות נוספות עד האיפוס"). הכשל של האחת עדיין לא מפיל את השנייה.
  const newcomer = await loadNewcomerTasks({ data: newcomerData, maintainersByRepo: maintainers, github: ctx.configured ? ctx.github : null, access: ctx.configured ? ctx.access : null, org })
  const settled = ctx.configured
    ? await fetchOpenTasks({ github: ctx.github, access: ctx.access, org, repoAreas: repoAreas(catalog.repos) }).then((value) => ({ value }), (error) => ({ error }))
    : null
  let result = null
  let loadError = null
  if (settled?.error) {
    console.error('Developer hub: open tasks failed:', settled.error?.message)
    loadError = githubErrorInfo(settled.error)
  } else if (settled) {
    result = settled.value
  }
  const visibleNames = new Set([...newcomer.rows.flatMap((t) => [t.repo, t.workRepo]), ...(result?.tasks || []).map((t) => t.repo)].map((r) => String(r).toLowerCase()))
  const names = repoHebrewNames(catalog.repos.filter((r) => visibleNames.has(r.repo.toLowerCase())))
  let general
  if (!ctx.configured) general = <GithubNotConfigured section={SECTION} />
  else if (!result) general = <GithubLoadError section={SECTION} error={loadError} githubUrl={openTasksGithubUrl(org)} />
  else {
    general = (
      <>
        {result.metaFailed && <Notice tone="warning" role={null}>לא הצלחנו לקרוא את לוח העבודה (תחום, עדיפות, מצב); התחום מוצג לפי המאגר.</Notice>}
        <TaskList tasks={result.tasks} truncated={result.truncated} names={names} labels={[...CONTRIBUTION_LABELS]} />
      </>
    )
  }

  return (
    <div className="flex flex-col gap-8">
      {ctx.configured && <VisibilityNote login={ctx.identity?.login} publicOnly={ctx.config.publicOnly} />}
      <NewcomerSection result={newcomer} names={names} />
      <section className="flex flex-col gap-3" aria-labelledby="all-open-tasks">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="all-open-tasks" className="text-title-lg text-on-surface">כל המשימות הפנויות</h2>
          <ExternalLink href={openTasksGithubUrl(org)} className="text-body-sm">אותה רשימה ב-GitHub</ExternalLink>
        </div>
        {general}
      </section>
    </div>
  )
}
