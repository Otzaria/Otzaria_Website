// משימות פתוחות לתרומה: issues פתוחים בארגון עם good first issue / help wanted ובלי assignee — מ-GitHub
// בזמן אמת (מטמון של דקה), רק במאגרים שהצופה רשאי לראות. בלי GITHUB_DEVHUB_TOKEN — "לא מוגדר".
import { GithubLoadError, GithubNotConfigured, VisibilityNote } from '@/components/developers/GithubStates'
import TaskList from '@/components/developers/TaskList'
import catalog from '@/data/developers/catalog.json'
import { repoHebrewNames } from '@/lib/devhub/catalog'
import { CONTRIBUTION_LABELS, fetchOpenTasks } from '@/lib/devhub/githubQueries'
import { devhubGithubContext } from '@/lib/devhub/serverContext'

const SECTION = 'משימות פתוחות'

export default async function DevelopersTasksPage() {
  const ctx = await devhubGithubContext()
  if (!ctx.configured) return <GithubNotConfigured section={SECTION} />
  let result
  try {
    result = await fetchOpenTasks({ github: ctx.github, access: ctx.access, org: ctx.config.org })
  } catch (error) {
    console.error('Developer hub: open tasks failed:', error?.message)
    return <GithubLoadError section={SECTION} />
  }
  return (
    <div className="flex flex-col gap-5">
      <VisibilityNote login={ctx.identity?.login} />
      <TaskList tasks={result.tasks} truncated={result.truncated} names={repoHebrewNames(catalog.repos)} labels={[...CONTRIBUTION_LABELS]} />
    </div>
  )
}
