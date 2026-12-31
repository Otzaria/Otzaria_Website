import { GithubLoadError, GithubNotConfigured, VisibilityNote } from '@/components/developers/GithubStates'
import catalog from '@/data/developers/catalog.json'
import { githubErrorInfo } from '@/lib/devhub/githubErrors'
import { isAutomationFeatureEnabled } from '@/lib/devhub/automation/flags'
import { loadHubScreen } from '@/lib/devhub/hub/loader'
import { mineTabById } from '@/lib/devhub/hub/mineTabs'
import { devhubGithubContext } from '@/lib/devhub/serverContext'
import { FETCH_DEFAULTS } from '@/lib/devhub/hub/fetch'
import { isActionEnabled, isActionsEnabled } from '@/lib/devhubActions/flags'
import { BULK_ACTION_IDS } from '@/lib/devhub/hub/bulkActions'
import { hasAppReportsAccess } from '@/lib/roles'
import HubScreen from './HubScreen'

const SECTIONS = { issues: 'כל האיסויים', prs: 'כל ה-PR' }
const MINE_SECTIONS = { issues: 'המשימות שלי', prs: 'ה-PRs שלי' }

/**
 * עמוד שרת משותף ל"כל האיסויים" ול"כל ה-PR" (ול"המשימות שלי" / "ה-PRs שלי", שהם אותו מסך עם לשונית): ההרשאה והטעינה המלאה בשרת
 * (loadHubScreen), והמסך עצמו בלקוח. ללקוח מגיעים רק מתארי המאגרים והפריטים שהצופה רשאי לראות.
 * mineTab — מזהה לשונית "שלי" (mineTabs.js): קובע את מצב הטעינה (פתוח / סגור) ואת המיון ההתחלי, ומפעיל את הלשוניות.
 * manage — ניהול ישיר מתוך הרשימה (issues בלבד); ברירת המחדל לפי מתגי השרת (כבוי כשהם כבויים).
 * @param {{ kind: 'issues'|'prs', searchParams: URLSearchParams|string, mineTab?: string|null, deps?: { context?: Function, load?: Function, manage?: object } }} props
 */
export default async function HubPage({ kind, searchParams, mineTab = null, deps = {} }) {
  const section = (mineTab ? MINE_SECTIONS : SECTIONS)[kind]
  const tab = mineTab ? mineTabById(kind, mineTab) : null
  const params = new URLSearchParams(searchParams)
  if (tab) params.set('state', tab.serverState)
  const ctx = await (deps.context ?? devhubGithubContext)()
  const manage = deps.manage ?? { actionsEnabled: isActionsEnabled(), takeEnabled: isAutomationFeatureEnabled('TAKE'), commentEnabled: Boolean(ctx.identity?.login && hasAppReportsAccess(ctx.session?.user) && isActionEnabled('add-comment')), bulkActions: kind === 'issues' && ctx.identity?.login && hasAppReportsAccess(ctx.session?.user) ? BULK_ACTION_IDS.filter((id) => isActionEnabled(id)) : [] }
  if (!ctx.configured) return <GithubNotConfigured section={section} />
  let data
  try {
    data = await (deps.load ?? loadHubScreen)({ github: ctx.github, access: ctx.access, org: ctx.config.org, catalogRepos: catalog.repos, kind, searchParams: tab ? params : searchParams, progressive: true })
  } catch (error) {
    console.error('Developer hub: all-items load failed:', githubErrorInfo(error).kind)
    return <GithubLoadError section={section} error={githubErrorInfo(error)} githubUrl={`https://github.com/orgs/${ctx.config.org}/${kind === 'issues' ? 'issues' : 'pulls'}`} />
  }
  const initialState = tab?.sort && !params.has('sort') ? { ...data.initialState, sort: tab.sort.map((x) => ({ ...x })) } : data.initialState
  return (
    <div className="flex flex-col gap-4">
      <VisibilityNote login={ctx.identity?.login} publicOnly={ctx.config.publicOnly} />
      <HubScreen kind={kind} descriptors={data.descriptors} items={data.items} partial={data.partial} reasons={data.reasons} repos={data.repos} total={data.total}
        fetchedAt={data.fetchedAt} serverState={data.serverState} initialState={initialState} viewerLogin={ctx.identity?.login ?? null} userId={ctx.session?.user?.id ?? null}
        manage={manage} mineTab={tab?.id ?? null}
        progressive={data.continuation !== undefined ? { continuation: data.continuation, totals: data.totals ?? {}, ciRepos: data.ciRepos ?? [], ciDegraded: Boolean(data.ciDegraded), capped: Boolean(data.capped), limits: { maxPages: FETCH_DEFAULTS.maxPages, maxItems: FETCH_DEFAULTS.maxItems } } : null} />
    </div>
  )
}
