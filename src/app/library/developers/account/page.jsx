import GithubLinkSection from '@/components/dashboard/GithubLinkSection'
import Notice from '@/components/ui/Notice'
import { getDevhubReadConfig } from '@/lib/devhub/readConfig'
import { isGithubLinkEnabled } from '@/lib/githubLink'
import { getDevhubGithub } from '@/lib/devhub/github'
import { orgRepoIndex } from '@/lib/devhub/visibility'
import { defaultDryRun } from '@/lib/devhub/flags'
import { devhubPageTitle } from '@/lib/devhub/sections'

export const metadata = { title: devhubPageTitle('account') }

export default async function DevelopersAccountPage() {
  const config = getDevhubReadConfig()
  let publicCount = null
  let failed = false
  if (config.token) {
    try {
      const index = await orgRepoIndex(getDevhubGithub(config), config.org)
      publicCount = [...index.values()].filter((r) => !r.private && !r.archived).length
    } catch { failed = true }
  }
  return (
    <div className="flex flex-col gap-5">
      <GithubLinkSection showUnavailable />
      <section className="flex flex-col gap-2" aria-labelledby="connection-status">
        <h2 id="connection-status" className="text-title-lg">מצב החיבורים</h2>
        <Notice tone={failed || !config.token ? 'warning' : 'info'} title="קריאת GitHub">
          {failed ? 'החיבור מוגדר, אבל לא הצלחנו לקרוא את רשימת המאגרים. יש לבדוק את הרשאות ההתקנה והמפתח.' : !config.token ? 'חיבור קריאה לא הוגדר בשרת.' : `מקור: ${config.source === 'bot-read' ? 'טוקן קריאה קצר-חיים של הבוט הקיים' : 'טוקן ייעודי'}. אותרו ${publicCount} מאגרים ציבוריים פעילים. המספר משקף את מה שהחיבור הצליח לקרוא.`}
        </Notice>
        <Notice tone={isGithubLinkEnabled() ? 'info' : 'warning'} title="קישור זהות אישית">{isGithubLinkEnabled() ? 'הגדרות הקישור קיימות. השלימו את החיבור לחשבון האישי למעלה.' : 'פרטי OAuth חסרים או שהקישור כבוי בשרת.'}</Notice>
        <Notice tone="info" title="הרשאות כתיבה">{defaultDryRun(process.env.DEVELOPER_HUB_ACTIONS_DRY_RUN, process.env) ? 'פעולות כתיבה במצב תצוגה מקדימה בלבד: נדרשים טוקנים נפרדים והגדרה מתאימה.' : 'תצורת כתיבה קיימת. בכל פעולה נבדקות גם הרשאות המשתמש והמאגר בפועל.'}</Notice>
        <p className="text-body-sm text-on-surface-variant">אין כאן חשיפה של מפתחות. חיבור הבוט לקריאה אינו מאפשר פעולות כתיבה או הצגת מאגרים פרטיים.</p>
      </section>
    </div>
  )
}
