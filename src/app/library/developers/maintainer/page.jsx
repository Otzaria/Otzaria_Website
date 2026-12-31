// תצוגת המתחזק (מפרט הבעלים §12): למתחזק שנבחר (?m=login, מטבלת המתחזקים המשוערת בקטלוג; ברירת המחדל —
// החשבון המקושר של הצופה אם הוא בטבלה) — המאגרים שלו, דיווחים חדשים, ממתינים להבהרה, PR לסקירה, PR שממתינים
// לכותב, PR עם בדיקות שנכשלו, PR שאולי מוכנים למיזוג ותלויות בין מאגרים. קריאה בלבד מ-GitHub, מסונן לפי הרשאת
// הצופה. האחריות מוסקת מפעילות ומסומנת "לפי פעילות, לא רשמי" עד שתתפרסם טבלת ההרשאות הרשמית.
import EmptyState from '@/components/ui/EmptyState'
import Ltr from '@/components/ui/Ltr'
import Notice from '@/components/ui/Notice'
import { GithubLoadError, GithubNotConfigured, VisibilityNote } from '@/components/developers/GithubStates'
import MaintainerPicker from '@/components/developers/MaintainerPicker'
import { DependencyList, MaintainerBucket, MaintainerRepoList } from '@/components/developers/MaintainerSections'
import catalog from '@/data/developers/catalog.json'
import dependencies from '@/data/developers/dependencies.json'
import { INFERRED_LABEL, repoAreas, repoHebrewNames } from '@/lib/devhub/catalog'
import { githubErrorInfo } from '@/lib/devhub/githubErrors'
import { NEW_REPORT_DAYS, dependenciesFor, fetchMaintainerView, maintainerDirectory, maintainerRepos } from '@/lib/devhub/maintainerView'
import { devhubGithubContext } from '@/lib/devhub/serverContext'
import { visibleOrgRepos } from '@/lib/devhub/visibility'
import { devhubPageTitle } from '@/lib/devhub/sections'

export const metadata = { title: devhubPageTitle('maintainer') }

const SECTION = 'תצוגת מתחזק'

const ghSearch = (q) => `https://github.com/issues?q=${encodeURIComponent(q)}`
const ghPulls = (q) => `https://github.com/pulls?q=${encodeURIComponent(q)}`

export default async function DevelopersMaintainerPage({ searchParams }) {
  const params = await searchParams
  const ctx = await devhubGithubContext()
  if (!ctx.configured) return <GithubNotConfigured section={SECTION} />
  let allowed
  try {
    allowed = new Set((await visibleOrgRepos({ github: ctx.github, access: ctx.access, org: ctx.config.org })).map((r) => r.name.toLowerCase()))
  } catch (error) { return <GithubLoadError section={SECTION} error={githubErrorInfo(error)} /> }
  const visibleCatalog = catalog.repos.filter((r) => allowed.has(r.repo.toLowerCase()))
  const DIRECTORY = maintainerDirectory(visibleCatalog)
  const requested = typeof params?.m === 'string' ? params.m : null
  const own = ctx.identity?.login ? DIRECTORY.find((m) => m.login.toLowerCase() === ctx.identity.login.toLowerCase()) : null
  const chosen = DIRECTORY.find((m) => m.login.toLowerCase() === String(requested || '').toLowerCase()) || (!requested ? own : null)
  const names = repoHebrewNames(visibleCatalog)
  const options = DIRECTORY.map((m) => ({ value: m.login, label: m.login, count: m.repos.length }))

  const header = (
    <div className="flex flex-col gap-3">
      <Notice tone="warning" role={null} title={INFERRED_LABEL}>
        האחריות על המאגרים מוסקת מפעילות ב-GitHub (מי מיזג וסקר לאחרונה), ולא מטבלת הרשאות רשמית — זו עוד לא פורסמה.
        אל תסתמכו עליה כהחלטה מי אחראי.
      </Notice>
      <div className="flex flex-wrap items-end gap-3"><MaintainerPicker options={options} value={chosen?.login ?? null} /></div>
    </div>
  )

  if (!chosen) {
    return (
      <div className="flex flex-col gap-5">
        {header}
        <EmptyState
          icon="manage_accounts"
          title={requested ? 'המתחזק לא נמצא בטבלה' : 'בחרו מתחזק'}
          description={requested
            ? 'אפשר לבחור רק מתחזק שמופיע בטבלת המתחזקים המשוערת בקטלוג.'
            : 'התצוגה מרכזת למתחזק את כל מה שממתין לו במאגרים שלו. כשהחשבון המקושר שלך מופיע בטבלה — הוא נבחר אוטומטית.'}
        />
      </div>
    )
  }

  const repos = maintainerRepos(visibleCatalog, chosen.login)
  const deps = dependenciesFor(dependencies.dependencies.filter((d) => allowed.has(d.from.toLowerCase()) && allowed.has(d.to.toLowerCase())), repos)
  const depList = <DependencyList deps={deps} kinds={dependencies._meta.kinds} names={names} />

  let view
  try {
    view = await fetchMaintainerView({ github: ctx.github, access: ctx.access, org: ctx.config.org, login: chosen.login, repos, repoAreas: repoAreas(visibleCatalog) })
  } catch (error) {
    console.error('Developer hub: maintainer view failed:', error?.message)
    return <div className="flex flex-col gap-6">{header}<GithubLoadError section={SECTION} error={githubErrorInfo(error)} /></div>
  }
  if (view.repos.length && view.failedRepos.length === view.repos.length) {
    return <div className="flex flex-col gap-6">{header}<GithubLoadError section={SECTION} error={githubErrorInfo(view.errors[0])} /></div>
  }
  const repoQ = view.repos.map((r) => `repo:Otzaria/${r}`).join(' ')
  const login = chosen.login

  return (
    <div className="flex flex-col gap-8">
      {header}
      <VisibilityNote login={ctx.identity?.login} publicOnly={ctx.config.publicOnly} />
      {view.failedRepos.length > 0 && <Notice tone="warning" role={null}>לא הצלחנו לטעון חלק מהמאגרים: <Ltr>{view.failedRepos.join(', ')}</Ltr>.</Notice>}
      {view.truncated && <Notice tone="warning" role={null}>בחלק מהרשימות מוצגות רק התוצאות הראשונות מ-GitHub.</Notice>}
      <MaintainerRepoList login={login} repos={repos} visible={view.repos} names={names} />
      {view.repos.length > 0 && (
        <>
          <MaintainerBucket id="m-new" title="דיווחים חדשים" hint={`נפתחו ב-${NEW_REPORT_DAYS} הימים האחרונים, ואין מי שמטפל בהם.`} rows={view.newReports} names={names}
            githubUrl={ghSearch(`is:issue is:open no:assignee ${repoQ}`)} empty="אין דיווחים חדשים שלא שויכו." />
          <MaintainerBucket id="m-info" title="ממתינים להבהרה" hint={'Status "ממתין למידע" בלוח העבודה, "ממתין: מדווח", או התווית question.'} rows={view.awaitingInfo} names={names}
            githubUrl={ghSearch(`is:issue is:open label:question ${repoQ}`)} empty="אין פריטים שממתינים להבהרה." />
          <MaintainerBucket id="m-review" title="PR שממתינים לסקירה שלו" kind="pr" names={names}
            hint={`גם PR שלא התבקשה בהם סקירה מאף אחד — משויכים אליו רק לפי האחריות המשוערת (${INFERRED_LABEL}).`}
            rows={view.awaitingReview} githubUrl={ghPulls(`is:pr is:open review-requested:${login}`)} empty="אין PR שממתינים לסקירה." />
          <MaintainerBucket id="m-author" title="PR שממתינים לתיקון של הכותב" kind="pr" names={names} hint="התבקשו שינויים, או שיש התנגשות מיזוג."
            rows={view.awaitingAuthor} githubUrl={ghPulls(`is:pr is:open review:changes_requested ${repoQ}`)} empty="אין PR שממתינים לכותב." />
          <MaintainerBucket id="m-failing" title="PR עם בדיקות שנכשלו" kind="pr" names={names}
            rows={view.failingChecks} githubUrl={ghPulls(`is:pr is:open status:failure ${repoQ}`)} empty="אין PR עם בדיקות שנכשלו." />
          <MaintainerBucket id="m-ready" title="PR שאולי מוכנים למיזוג" kind="pr" names={names} hint="אושרו (או שאין חובת סקירה), הבדיקות עברו ואין התנגשות. ההחלטה למזג — ב-GitHub."
            rows={view.readyToMerge} githubUrl={ghPulls(`is:pr is:open review:approved ${repoQ}`)} empty="אין PR שנראים מוכנים למיזוג." />
        </>
      )}
      {depList}
    </div>
  )
}
