import { GithubLoadError, GithubNotConfigured, VisibilityNote } from '@/components/developers/GithubStates'
import catalog from '@/data/developers/catalog.json'
import { githubErrorInfo } from '@/lib/devhub/githubErrors'
import { loadHubScreen } from '@/lib/devhub/hub/loader'
import { devhubGithubContext } from '@/lib/devhub/serverContext'
import HubScreen from './HubScreen'

const SECTIONS = { issues: 'כל האיסויים', prs: 'כל ה-PR' }

/**
 * עמוד שרת משותף ל"כל האיסויים" ול"כל ה-PR": ההרשאה והטעינה המלאה בשרת (loadHubScreen), והמסך עצמו בלקוח.
 * ללקוח מגיעים רק מתארי המאגרים והפריטים שהצופה רשאי לראות.
 * @param {{ kind: 'issues'|'prs', searchParams: URLSearchParams|string, deps?: { context?: Function, load?: Function } }} props
 */
export default async function HubPage({ kind, searchParams, deps = {} }) {
  const section = SECTIONS[kind]
  const ctx = await (deps.context ?? devhubGithubContext)()
  if (!ctx.configured) return <GithubNotConfigured section={section} />
  let data
  try {
    data = await (deps.load ?? loadHubScreen)({ github: ctx.github, access: ctx.access, org: ctx.config.org, catalogRepos: catalog.repos, kind, searchParams })
  } catch (error) {
    console.error('Developer hub: all-items load failed:', githubErrorInfo(error).kind)
    return <GithubLoadError section={section} error={githubErrorInfo(error)} githubUrl={`https://github.com/orgs/${ctx.config.org}/${kind === 'issues' ? 'issues' : 'pulls'}`} />
  }
  return (
    <div className="flex flex-col gap-4">
      <VisibilityNote login={ctx.identity?.login} />
      <HubScreen kind={kind} descriptors={data.descriptors} items={data.items} partial={data.partial} reasons={data.reasons} repos={data.repos} total={data.total}
        fetchedAt={data.fetchedAt} serverState={data.serverState} initialState={data.initialState} viewerLogin={ctx.identity?.login ?? null} userId={ctx.session?.user?.id ?? null} />
    </div>
  )
}
