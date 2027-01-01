import Link from 'next/link'
import EmptyState from '@/components/ui/EmptyState'
import Notice from '@/components/ui/Notice'
import Ltr from '@/components/ui/Ltr'
import { describeGithubError } from '@/lib/devhub/githubErrors'
import ExternalLink from './ExternalLink'

/**
 * מצבי החיבור ל-GitHub בלשוניות שתלויות בו. אין כאן אף פעם נתוני דוגמה: בלי טוקן — "לא מוגדר" מפורש.
 */

/** לא הוגדר טוקן קריאה בשרת (GITHUB_DEVHUB_TOKEN) */
export function GithubNotConfigured({ section }) {
  return (
    <EmptyState
      icon="cloud_off"
      title={`${section}: לא מוגדר`}
      actions={<Link href="/library/developers/account" className="text-primary underline">בדיקת מצב החיבור וקישור החשבון</Link>}
      description={(
        <>
          לא נמצא חיבור קריאה מוגדר בשרת: טוקן ייעודי (<Ltr className="font-mono">GITHUB_DEVHUB_TOKEN</Ltr>) או התקנת הבוט הקיימת. אין נתונים חיים להצגה.
          הנתונים בלשונית הזו מגיעים רק מ-GitHub, בלי נתוני דוגמה.
        </>
      )}
    />
  )
}

/**
 * הטעינה מ-GitHub נכשלה — הודעה בעברית לפי סוג השגיאה (githubErrors.js): מגבלת קצב (עם שעת האיפוס),
 * GitHub לא זמין (timeout / 5xx, אחרי ניסיון חוזר), טוקן נדחה, או שגיאה כללית. תמיד עם קישור ל-GitHub עצמו.
 * @param {{ section: string, error?: {kind:string, resetAt:number|null, timeout:boolean}|null, githubUrl?: string }} props
 */
export function GithubLoadError({ section, error = null, githubUrl = 'https://github.com/Otzaria' }) {
  const { title, description } = describeGithubError(error, section)
  return (
    <EmptyState
      icon={error?.kind === 'rate-limit' ? 'hourglass_top' : 'sync_problem'}
      title={title}
      description={description}
      role="alert"
      actions={<ExternalLink href={githubUrl}>פתיחה ב-GitHub</ExternalLink>}
    />
  )
}

/** יש קישור לחשבון GitHub, אבל GitHub לא אישר אותו כרגע (תקלה, מגבלת קצב, חשבון שנמחק) — לא לומר "אין חשבון מקושר" */
export function GithubIdentityUnverified() {
  return (
    <EmptyState
      icon="sync_problem"
      title="לא הצלחנו לאמת את חשבון ה-GitHub שלכם"
      description="החשבון מקושר, אבל GitHub לא אישר אותו כרגע. נסו שוב בעוד דקה; אם זה נמשך, קשרו את החשבון מחדש באזור האישי."
      role="alert"
      actions={<ExternalLink href="https://github.com/Otzaria">פתיחה ב-GitHub</ExternalLink>}
    />
  )
}

/** מה הצופה רואה: ציבורי בלבד, או גם מאגרים פרטיים שלחשבון המקושר יש בהם הרשאה */
export function VisibilityNote({ login, publicOnly = false }) {
  if (publicOnly) return <Notice tone="info" role={null}>חיבור הבוט מוגבל לקריאת מאגרים ציבוריים; קישור החשבון אינו מרחיב את היקף ההרשאה.</Notice>
  return login ? (
    <Notice tone="info" role={null}>
      מוצגים מאגרים ציבוריים, ומאגרים פרטיים שלחשבון <Ltr>{login}</Ltr> יש בהם הרשאה. הנתונים מתעדכנים מ-GitHub כל דקה.
    </Notice>
  ) : (
    <Notice tone="info" role={null}>
      מוצגים מאגרים ציבוריים בלבד (אין חשבון GitHub מקושר, או שלא ניתן היה לאמת אותו כרגע). הנתונים מתעדכנים מ-GitHub כל דקה.
    </Notice>
  )
}
