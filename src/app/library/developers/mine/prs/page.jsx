// "ה-PRs שלי" (§35): אותו מסך של כל ה-PR (HubPage), עם לשוניות: שאני כתבתי / שהוקצו אליי / ביקשו ממני לסקור / ממתינים לתיקון שלי /
// במאגרים שבאחריותי. תלוי בחשבון GitHub מקושר (#324).
import EmptyState from '@/components/ui/EmptyState'
import { GithubIdentityUnverified, GithubNotConfigured } from '@/components/developers/GithubStates'
import HubPage from '@/components/developers/hub/HubPage'
import { GITHUB_IDENTITY_AVAILABLE, getViewerGithubId } from '@/lib/devhub/identity'
import { toSearchParams } from '@/lib/devhub/hub/loader'
import { normalizeMineTab } from '@/lib/devhub/hub/mineTabs'
import { devhubGithubContext } from '@/lib/devhub/serverContext'
import { devhubPageTitle } from '@/lib/devhub/sections'

export const metadata = { title: devhubPageTitle('mine-prs') }

export default async function DevelopersMinePrsPage({ searchParams } = {}) {
  const params = toSearchParams(await searchParams)
  const ctx = await devhubGithubContext()
  if (!ctx.configured) return <GithubNotConfigured section="ה-PRs שלי" />
  if (!ctx.identity) {
    if (await getViewerGithubId(ctx.session?.user)) return <GithubIdentityUnverified />
    return (
      <EmptyState
        icon="link_off"
        title="אין חשבון GitHub מקושר"
        description={GITHUB_IDENTITY_AVAILABLE
          ? 'כדי לראות כאן את ה-PRs שלך, קשרו חשבון GitHub באזור האישי.'
          : 'קישור חשבון GitHub לאתר עדיין אינו זמין. כשיתווסף, יופיעו כאן ה-PRs שלך.'}
      />
    )
  }
  return <HubPage kind="prs" searchParams={params} mineTab={normalizeMineTab('prs', params.get('tab'))} deps={{ context: async () => ctx }} />
}
