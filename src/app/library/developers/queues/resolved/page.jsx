// אימות פתרונות — מפתח ומנהל כללי בלבד. issues פתוחים במאגר אוצריא עם PR מקושר: האם ה-PR הסוגר מוזג
// ושוחרר בגרסה האחרונה (resolvedQueue.js). קריאה בלבד מ-GitHub; בלי GITHUB_DEVHUB_TOKEN — "לא מוגדר".
import NoAccess from '@/components/admin/list/NoAccess'
import Notice from '@/components/ui/Notice'
import { GithubLoadError, GithubNotConfigured } from '@/components/developers/GithubStates'
import ResolvedQueue from '@/components/developers/ResolvedQueue'
import { searchIssues } from '@/lib/devhub/githubQueries'
import { githubErrorInfo } from '@/lib/devhub/githubErrors'
import { fetchResolvedQueue } from '@/lib/devhub/resolvedQueue'
import { DEVELOPER_ONLY_TEXT } from '@/lib/devhub/sections'
import { devhubDeveloperUser, devhubGithubContext } from '@/lib/devhub/serverContext'

const SECTION = 'אימות פתרונות'
const REPO = 'otzaria'

export default async function DevelopersResolvedPage() {
  const ctx = await devhubGithubContext()
  if (!(await devhubDeveloperUser(ctx.session))) return <NoAccess description={DEVELOPER_ONLY_TEXT} />
  if (!ctx.configured) return <GithubNotConfigured section={SECTION} />
  let queue = null
  let loadError = null
  try {
    if (await ctx.access.canSee(REPO)) queue = await fetchResolvedQueue({ github: ctx.github, access: ctx.access, org: ctx.config.org, repo: REPO, searchIssues })
  } catch (error) {
    console.error('Developer hub: resolved queue failed:', error?.message)
    loadError = githubErrorInfo(error)
  }
  if (!queue) return <GithubLoadError section={SECTION} error={loadError} />
  return (
    <div className="flex flex-col gap-5">
      <Notice tone="info" role={null}>
        issues פתוחים במאגר התוכנה שיש להם PR מקושר. &quot;שוחרר&quot; — רק כשכל ה-PR הסוגרים מוזגו ונמצאים בגרסה האחרונה שפורסמה. ההחלטה והסגירה — ב-GitHub.
      </Notice>
      {queue.truncated && <Notice tone="warning" role={null}>מוצגים רק 200 ה-issues שעודכנו לאחרונה.</Notice>}
      {queue.comparesCapped && <Notice tone="warning" role={null}>חלק מה-PR לא נבדקו מול הגרסה (מגבלת בקשות) ומסומנים &quot;לא ידוע&quot;.</Notice>}
      <ResolvedQueue rows={queue.rows} release={queue.release} />
    </div>
  )
}
