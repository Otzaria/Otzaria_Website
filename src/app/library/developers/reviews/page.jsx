// תור הסקירה: ה-PR הפתוחים במאגרים שהוגדרו (DEVELOPER_HUB_REVIEW_REPOS), מסווגים לפי על מי הם מחכים
// (prWaiting.classify), לפי מאגר ולפי מתחזק. קריאה בלבד מ-GitHub; בלי GITHUB_DEVHUB_TOKEN — "לא מוגדר".
import Notice from '@/components/ui/Notice'
import { GithubLoadError, GithubNotConfigured, VisibilityNote } from '@/components/developers/GithubStates'
import ReviewQueue from '@/components/developers/ReviewQueue'
import catalog from '@/data/developers/catalog.json'
import { maintainersByRepo, repoAreas, repoHebrewNames } from '@/lib/devhub/catalog'
import { fetchReviewQueue } from '@/lib/devhub/githubQueries'
import { githubErrorInfo } from '@/lib/devhub/githubErrors'
import { devhubGithubContext } from '@/lib/devhub/serverContext'
import { devhubPageTitle } from '@/lib/devhub/sections'

export const metadata = { title: devhubPageTitle('reviews') }

const SECTION = 'תור הסקירה'
const AREAS = repoAreas(catalog.repos)
const withAreas = (rows) => rows.map((r) => ({ ...r, area: AREAS[r.repo] || null }))

export default async function DevelopersReviewsPage() {
  const ctx = await devhubGithubContext()
  if (!ctx.configured) return <GithubNotConfigured section={SECTION} />
  let queue
  try {
    queue = await fetchReviewQueue({ github: ctx.github, access: ctx.access, org: ctx.config.org, repos: ctx.config.reviewRepos })
  } catch (error) {
    console.error('Developer hub: review queue failed:', error?.message)
    return <GithubLoadError section={SECTION} error={githubErrorInfo(error)} />
  }
  if (queue.repos.length && queue.failedRepos.length === queue.repos.length) return <GithubLoadError section={SECTION} error={githubErrorInfo(queue.errors[0])} />
  const visible = new Set(queue.repos.map((r) => r.toLowerCase()))
  const visibleCatalog = catalog.repos.filter((r) => visible.has(r.repo.toLowerCase()))
  return (
    <div className="flex flex-col gap-5">
      <VisibilityNote login={ctx.identity?.login} publicOnly={ctx.config.publicOnly} />
      {queue.failedRepos.length > 0 && (
        <Notice tone="warning" role={null}>לא הצלחנו לטעון חלק מהמאגרים: {queue.failedRepos.join(', ')}.</Notice>
      )}
      {queue.truncatedRepos.length > 0 && (
        <Notice tone="warning" role={null}>מוצגים רק 100 ה-PR שעודכנו לאחרונה ב: {queue.truncatedRepos.join(', ')}.</Notice>
      )}
      <ReviewQueue rows={withAreas(queue.rows)} names={repoHebrewNames(visibleCatalog)} maintainersByRepo={maintainersByRepo(visibleCatalog)} />
    </div>
  )
}
