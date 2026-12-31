import Notice from '@/components/ui/Notice'
import RepoCatalog from '@/components/developers/RepoCatalog'
import { GithubLoadError, GithubNotConfigured } from '@/components/developers/GithubStates'
import catalog from '@/data/developers/catalog.json'
import { devhubGithubContext } from '@/lib/devhub/serverContext'
import { visibleOrgRepos } from '@/lib/devhub/visibility'
import { githubErrorInfo } from '@/lib/devhub/githubErrors'
import { devhubPageTitle } from '@/lib/devhub/sections'

export const metadata = { title: devhubPageTitle('repos') }

export default async function DevelopersReposPage() {
  const ctx = await devhubGithubContext()
  if (!ctx.configured) return <GithubNotConfigured section="קטלוג המאגרים" />
  let repos
  try {
    const live = await visibleOrgRepos({ github: ctx.github, access: ctx.access, org: ctx.config.org })
    const known = new Map(catalog.repos.map((r) => [r.repo.toLowerCase(), r]))
    repos = live.map((r) => ({
      ...known.get(r.name.toLowerCase()), repo: r.name,
      url: `https://github.com/${ctx.config.org}/${encodeURIComponent(r.name)}`,
      kind: r.fork ? 'Fork' : known.get(r.name.toLowerCase())?.kind || 'פעיל',
      technology: known.get(r.name.toLowerCase())?.technology || r.technology,
      heDescription: known.get(r.name.toLowerCase())?.heDescription || r.description,
      descriptionSource: known.get(r.name.toLowerCase())?.descriptionSource || 'github',
    }))
  } catch (error) { return <GithubLoadError section="קטלוג המאגרים" error={githubErrorInfo(error)} /> }
  return (
    <div className="flex flex-col gap-5">
      <Notice tone="info" title="שמות ותיאורים מוצעים">
        מוצגים המאגרים שאינם בארכיון ושיש לכם הרשאה לראות ב-GitHub. שמות ותחומי אחריות משוערים מסומנים בהתאם.
      </Notice>
      <RepoCatalog repos={repos} />
    </div>
  )
}
