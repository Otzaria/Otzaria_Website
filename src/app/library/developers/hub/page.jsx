// דף הבית של מרכז העבודה: תמונת מצב אמיתית (ממתינים לסיווג, משימות פנויות, בסקירה, בדיקות נכשלות, התנגשויות, ממתינים לי) וקישורים
// למסכים הקיימים. נטען עם הרשאות הצופה בלבד (loadHubScreen), והספירות מחושבות מאותם כללים שבמסכים עצמם (hub/overview.js).
import { GithubLoadError, GithubNotConfigured, VisibilityNote } from '@/components/developers/GithubStates'
import HubOverview from '@/components/developers/hub/HubOverview'
import PreferredHome from '@/components/developers/hub/PreferredHome'
import catalog from '@/data/developers/catalog.json'
import routingQueues from '@/data/developers/routing-queues.json'
import { isTransferEnabled } from '@/lib/devhub/transfer/flags'
import { isAutomationFeatureEnabled } from '@/lib/devhub/automation/flags'
import { normalizeQueues } from '@/lib/devhub/automation/freeTasksLoader'
import { getAutomationStore } from '@/lib/devhub/automation/serverStore'
import { loadQueueConfig } from '@/lib/devhub/automation/queueStore'
import { githubErrorInfo } from '@/lib/devhub/githubErrors'
import { loadHubScreen } from '@/lib/devhub/hub/loader'
import { buildOverview } from '@/lib/devhub/hub/overview'
import { devhubTabs, devhubPageTitle } from '@/lib/devhub/sections'
import { devhubGithubContext } from '@/lib/devhub/serverContext'
import { isActionsEnabled } from '@/lib/devhubActions/flags'

export const metadata = { title: devhubPageTitle('hub') }

const SECTION = 'מרכז העבודה'

export default async function DevelopersHubPage({ deps = {} } = {}) {
  const ctx = await (deps.context ?? devhubGithubContext)()
  if (!ctx.configured) return <GithubNotConfigured section={SECTION} />
  const load = (kind) => (deps.load ?? loadHubScreen)({ github: ctx.github, access: ctx.access, org: ctx.config.org, catalogRepos: catalog.repos, kind, searchParams: '' })
  const [issues, prs] = await Promise.allSettled([load('issues'), load('prs')])
  if (issues.status === 'rejected' && prs.status === 'rejected') {
    console.error('Developer hub: overview failed:', githubErrorInfo(issues.reason).kind)
    return <GithubLoadError section={SECTION} error={githubErrorInfo(issues.reason)} githubUrl={`https://github.com/orgs/${ctx.config.org}`} />
  }
  const missing = [issues.status === 'rejected' ? 'issues' : null, prs.status === 'rejected' ? 'prs' : null].filter(Boolean)
  const loaded = [issues, prs].filter((r) => r.status === 'fulfilled').map((r) => r.value)
  let queues = normalizeQueues(routingQueues)
  let queuesUnavailable = false
  try { queues = (await loadQueueConfig(deps.store ?? getAutomationStore(), routingQueues)).queues }
  catch { queuesUnavailable = true }
  const overview = buildOverview({
    issues: issues.status === 'fulfilled' ? issues.value.items : [], prs: prs.status === 'fulfilled' ? prs.value.items : [],
    viewerLogin: ctx.identity?.login ?? null, queues, partial: queuesUnavailable || loaded.some((d) => d.partial), missing,
  })
  const reasons = [
    ...loaded.flatMap((d) => d.reasons || []).filter((r) => r.affectsCompleteness !== false),
    ...(queuesUnavailable ? [{ code: 'queues-unavailable', he: 'לא ניתן לטעון את תורי האחריות השמורים' }] : []),
    ...missing.map((k) => ({ code: `missing-${k}`, he: k === 'issues' ? 'טעינת האיסויים נכשלה' : 'טעינת ה-PR נכשלה' })),
  ].filter((r, i, all) => all.findIndex((x) => x.code === r.code) === i)
  const sections = devhubTabs(ctx.session?.user, { actionsEnabled: isActionsEnabled(), takeEnabled: isAutomationFeatureEnabled('TAKE'), rulesEnabled: isAutomationFeatureEnabled('RULES'), transferEnabled: isTransferEnabled() })
    .filter((s) => s.id !== 'hub')
  const fetchedAt = loaded.map((d) => d.fetchedAt).filter(Boolean).sort()[0]
  return (
    <div className="flex flex-col gap-4">
      <PreferredHome userId={ctx.session?.user?.id ?? null} />
      <VisibilityNote login={ctx.identity?.login} publicOnly={ctx.config.publicOnly} />
      <HubOverview overview={overview} sections={sections} reasons={reasons} fetchedAt={fetchedAt} />
    </div>
  )
}
