// תור העברת issues — מפתח ומנהל כללי בלבד, תצוגה בלבד. ההמלצות מקובץ הצעות מתוארך (סקר הארגון);
// כשיש GITHUB_DEVHUB_TOKEN — המצב החי של כל issue מ-GitHub מחליף את הצילום. בלי טוקן — הצילום, מסומן כך.
import NoAccess from '@/components/admin/list/NoAccess'
import Ltr from '@/components/ui/Ltr'
import Notice from '@/components/ui/Notice'
import ExternalLink from '@/components/developers/ExternalLink'
import TransferQueue from '@/components/developers/TransferQueue'
import { GithubLoadError, GithubNotConfigured } from '@/components/developers/GithubStates'
import { visibleOrgRepos } from '@/lib/devhub/visibility'
import { githubErrorInfo } from '@/lib/devhub/githubErrors'
import catalog from '@/data/developers/catalog.json'
import transfer from '@/data/developers/transfer-proposals.json'
import { repoHebrewNames } from '@/lib/devhub/catalog'
import { DEVELOPER_ONLY_TEXT, devhubPageTitle } from '@/lib/devhub/sections'
import { devhubDeveloperUser, devhubGithubContext } from '@/lib/devhub/serverContext'
import { TRANSFER_FIX_PR, buildTransferRows, fetchLiveIssues, isTransferFixDeployed } from '@/lib/devhub/transferQueue'

export const metadata = { title: devhubPageTitle('transfer') }

export default async function DevelopersTransferPage() {
  const ctx = await devhubGithubContext()
  if (!(await devhubDeveloperUser(ctx.session))) return <NoAccess description={DEVELOPER_ONLY_TEXT} />
  const { sourceRepo, snapshotDate } = transfer._meta
  if (!ctx.configured) return <GithubNotConfigured section="תור העברות" />
  let rows, visibleCatalog
  const transferFixDeployed = isTransferFixDeployed()
  let allowed
  try {
    allowed = new Set((await visibleOrgRepos({ github: ctx.github, access: ctx.access, org: ctx.config.org })).map((r) => r.name.toLowerCase()))
  } catch (error) {
    return <GithubLoadError section="תור העברות" error={githubErrorInfo(error)} />
  }
  if (!allowed.has(sourceRepo.toLowerCase())) return <NoAccess description={DEVELOPER_ONLY_TEXT} />
  try {
    visibleCatalog = catalog.repos.filter((r) => allowed.has(r.repo.toLowerCase()))
    const proposals = transfer.proposals.filter((p) => allowed.has(p.targetRepo.toLowerCase()) &&
      (p.alternatives || []).every((r) => allowed.has(r.toLowerCase())))
    const live = await fetchLiveIssues(ctx.github, ctx.config.org, sourceRepo, proposals.map((p) => p.number), { access: ctx.access })
    // Never fall back to historical titles for a missing/inaccessible issue after a transfer.
    rows = buildTransferRows({ proposals: proposals.filter((p) => live.get(p.number)), sourceRepo, org: ctx.config.org, live, transferFixDeployed })
  } catch (error) {
    return <GithubLoadError section="תור העברות" error={githubErrorInfo(error)} />
  }
  return (
    <div className="flex flex-col gap-5">
      <Notice tone="info" role={null} title="הצעות בלבד — אין כאן פעולה">
        ההמלצות על מאגר היעד מסקר הארגון (<Ltr>{snapshotDate}</Ltr>), והן אינן החלטה. ההעברה עצמה נעשית ידנית ב-GitHub.
      </Notice>
      {!transferFixDeployed && (
        <Notice tone="warning" role={null} title="דיווחים מהתוכנה חסומים להעברה">
          עד שתיקון ההעברה באתר ימוזג, ייפרס ויאומת (<ExternalLink href={TRANSFER_FIX_PR}><Ltr>Otzaria_Website#322</Ltr></ExternalLink>),
          העברה של issue שנפתח מדיווח בתוכנה נראית לאתר כסגירה, והמדווח מקבל הודעה שגויה.
        </Notice>
      )}
      <TransferQueue rows={rows} names={repoHebrewNames(visibleCatalog)} />
    </div>
  )
}
