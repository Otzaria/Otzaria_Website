// תור העברת issues — מפתח ומנהל כללי בלבד, תצוגה בלבד. ההמלצות מקובץ הצעות מתוארך (סקר הארגון);
// כשיש GITHUB_DEVHUB_TOKEN — המצב החי של כל issue מ-GitHub מחליף את הצילום. בלי טוקן — הצילום, מסומן כך.
import NoAccess from '@/components/admin/list/NoAccess'
import Ltr from '@/components/ui/Ltr'
import Notice from '@/components/ui/Notice'
import ExternalLink from '@/components/developers/ExternalLink'
import TransferQueue from '@/components/developers/TransferQueue'
import catalog from '@/data/developers/catalog.json'
import transfer from '@/data/developers/transfer-proposals.json'
import { repoHebrewNames } from '@/lib/devhub/catalog'
import { DEVELOPER_ONLY_TEXT } from '@/lib/devhub/sections'
import { devhubDeveloperUser, devhubGithubContext } from '@/lib/devhub/serverContext'
import { TRANSFER_FIX_PR, buildTransferRows, fetchLiveIssues, isTransferFixDeployed } from '@/lib/devhub/transferQueue'

export default async function DevelopersTransferPage() {
  const ctx = await devhubGithubContext()
  if (!(await devhubDeveloperUser(ctx.session))) return <NoAccess description={DEVELOPER_ONLY_TEXT} />
  const { sourceRepo, snapshotDate } = transfer._meta
  let live = null
  let liveFailed = false
  if (ctx.configured) {
    try {
      if (await ctx.access.canSee(sourceRepo)) {
        live = await fetchLiveIssues(ctx.github, ctx.config.org, sourceRepo, transfer.proposals.map((p) => p.number), { access: ctx.access })
      }
    } catch (error) {
      console.error('Developer hub: transfer live state failed:', error?.message)
      liveFailed = true
    }
  }
  const transferFixDeployed = isTransferFixDeployed()
  const rows = buildTransferRows({ proposals: transfer.proposals, sourceRepo, org: 'Otzaria', live, transferFixDeployed })
  return (
    <div className="flex flex-col gap-5">
      <Notice tone="info" role={null} title="הצעות בלבד — אין כאן פעולה">
        ההמלצות על מאגר היעד מסקר הארגון (<Ltr>{snapshotDate}</Ltr>), והן אינן החלטה. ההעברה עצמה נעשית ידנית ב-GitHub.
      </Notice>
      {!ctx.configured && (
        <Notice tone="warning" role={null} title="מצב חי מ-GitHub: לא מוגדר">
          בלי <Ltr className="font-mono">GITHUB_DEVHUB_TOKEN</Ltr> מוצג הצילום מ-<Ltr>{snapshotDate}</Ltr> — ייתכן שחלק מה-issues כבר נסגרו או הועברו.
        </Notice>
      )}
      {liveFailed && <Notice tone="warning" role={null}>הטעינה של המצב החי מ-GitHub נכשלה; מוצג הצילום מ-<Ltr>{snapshotDate}</Ltr>.</Notice>}
      {!transferFixDeployed && (
        <Notice tone="warning" role={null} title="דיווחים מהתוכנה חסומים להעברה">
          עד שתיקון ההעברה באתר ימוזג, ייפרס ויאומת (<ExternalLink href={TRANSFER_FIX_PR}><Ltr>Otzaria_Website#322</Ltr></ExternalLink>),
          העברה של issue שנפתח מדיווח בתוכנה נראית לאתר כסגירה, והמדווח מקבל הודעה שגויה.
        </Notice>
      )}
      <TransferQueue rows={rows} names={repoHebrewNames(catalog.repos)} />
    </div>
  )
}
