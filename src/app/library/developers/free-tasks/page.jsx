// משימות פנויות (§32) — כבוי כברירת מחדל: בלי DEVELOPER_HUB_AUTOMATION_ENABLED + DEVELOPER_HUB_AUTOMATION_TAKE הדף מחזיר 404 (והלשונית
// לא מוצגת). לקיחה / שחרור / בקשה עוברים דרך /api/developers/automation (שערים בשרת, dry-run כברירת מחדל). אחראי ניתוב (route:<תור>)
// מוצג בנפרד מהמפתח המבצע.
import { notFound } from 'next/navigation'
import { GithubLoadError, GithubNotConfigured, VisibilityNote } from '@/components/developers/GithubStates'
import FreeTasksScreen from '@/components/developers/automation/FreeTasksScreen'
import catalog from '@/data/developers/catalog.json'
import routingQueues from '@/data/developers/routing-queues.json'
import { isAutomationFeatureEnabled } from '@/lib/devhub/automation/flags'
import { loadFreeTasks } from '@/lib/devhub/automation/freeTasksLoader'
import { loadQueueConfig } from '@/lib/devhub/automation/queueStore'
import { getAutomationStore } from '@/lib/devhub/automation/serverStore'
import { githubErrorInfo } from '@/lib/devhub/githubErrors'
import { devhubGithubContext } from '@/lib/devhub/serverContext'
import { devhubPageTitle } from '@/lib/devhub/sections'

export const metadata = { title: devhubPageTitle('free-tasks') }

const SECTION = 'משימות פנויות'

export default async function DevelopersFreeTasksPage({ deps = {} } = {}) {
  if (!isAutomationFeatureEnabled('TAKE')) notFound()
  const ctx = await (deps.context ?? devhubGithubContext)()
  if (!ctx.configured) return <GithubNotConfigured section={SECTION} />
  let data
  try {
    data = await (deps.load ?? loadFreeTasks)({
      github: ctx.github, access: ctx.access, org: ctx.config.org, catalogRepos: catalog.repos, store: deps.store ?? getAutomationStore(),
      viewerLogin: ctx.identity?.login ?? null, queues: (await loadQueueConfig(deps.store ?? getAutomationStore(), routingQueues)).queues,
    })
  } catch (error) {
    console.error('Developer hub: free tasks load failed:', githubErrorInfo(error).kind)
    return <GithubLoadError section={SECTION} error={githubErrorInfo(error)} githubUrl={`https://github.com/orgs/${ctx.config.org}/issues`} />
  }
  return (
    <div className="flex flex-col gap-4">
      <VisibilityNote login={ctx.identity?.login} publicOnly={ctx.config.publicOnly} />
      <FreeTasksScreen model={data.model} partial={data.partial} reasons={data.reasons} fetchedAt={data.fetchedAt} claimsFailed={data.claimsFailed} />
    </div>
  )
}
