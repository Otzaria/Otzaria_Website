// "המשימות שלי" (§34): אותו מסך של כל האיסויים (HubPage), עם לשוניות: פתוחות / הושלמו / משותפות / חסומות / ממתינות לפעולה שלי /
// עם PR / לפי גרסת יעד. תלוי בחשבון GitHub מקושר (#324): בלעדיו הדף מציג הסבר בלבד, בלי פנייה ל-GitHub;
// חשבון מקושר ש-GitHub לא אישר כרגע — הודעה נפרדת.
// ה-PRs שלי: /mine/prs.
import EmptyState from '@/components/ui/EmptyState'
import { GithubIdentityUnverified, GithubNotConfigured } from '@/components/developers/GithubStates'
import HubPage from '@/components/developers/hub/HubPage'
import { GITHUB_IDENTITY_AVAILABLE, getViewerGithubId } from '@/lib/devhub/identity'
import { toSearchParams } from '@/lib/devhub/hub/loader'
import { normalizeMineTab } from '@/lib/devhub/hub/mineTabs'
import { devhubGithubContext } from '@/lib/devhub/serverContext'
import { devhubPageTitle } from '@/lib/devhub/sections'

export const metadata = { title: devhubPageTitle('mine') }

export default async function DevelopersMinePage({ searchParams } = {}) {
  const params = toSearchParams(await searchParams)
  const ctx = await devhubGithubContext()
  if (!ctx.configured) return <GithubNotConfigured section="המשימות שלי" />
  if (!ctx.identity) {
    if (await getViewerGithubId(ctx.session?.user)) return <GithubIdentityUnverified />
    return (
      <EmptyState
        icon="link_off"
        title="אין חשבון GitHub מקושר"
        description={GITHUB_IDENTITY_AVAILABLE
          ? 'כדי לראות כאן את המשימות שלך, קשרו חשבון GitHub באזור האישי.'
          : 'קישור חשבון GitHub לאתר עדיין אינו זמין. כשיתווסף, יופיעו כאן המשימות שמשויכות אליך.'}
      />
    )
  }
  return <HubPage kind="issues" searchParams={params} mineTab={normalizeMineTab('issues', params.get('tab'))} deps={{ context: async () => ctx }} />
}
