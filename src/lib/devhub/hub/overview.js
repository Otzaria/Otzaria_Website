/**
 * תמונת המצב של דף הבית של מרכז העבודה (§22) — טהור, מעל פריטי WorkItem שכבר סוננו להרשאה בשרת (אין כאן ספירה של מאגר
 * שהצופה לא רואה). כל מספר מגיע עם הקישור למסך שמראה את אותם פריטים, והספירות מחושבות מאותם כללים שבמסכים עצמם.
 *
 *  - ממתינים לסיווג: issues פתוחים בסטטוס "ממתין לסיווג" (או waitingOn=triage).
 *  - משימות פנויות: מה ש-buildFreeTasksModel מגדיר כפנוי (לא כולל חסומות / ממתינות לסיווג / להחלטה — אלה "אינן ברות-לקיחה").
 *  - בסקירה: PR פתוחים שממתינים לסוקר.
 *  - בדיקות נכשלות / התנגשויות: PR פתוחים (לא טיוטה) עם CI כושל או התנגשות מיזוג.
 *  - ממתינים לי: משימות שהכדור אצלי + PR שהתבקשתי לסקור או שממתינים לתיקון שלי (אותן הגדרות כמו לשוניות "שלי").
 */
import { buildFreeTasksModel } from '../automation/freeTasks.js'
import { DEVHUB_BASE } from '../sections.js'
import { mineTabById } from './mineTabs.js'

const FREE_TAKEABLE = new Set(['ready', 'starter', 'complex'])
const openPr = (p) => p.kind === 'pr' && p.state === 'open' && !p.merged
const openIssue = (i) => i.kind === 'issue' && i.state === 'open'

/**
 * @typedef {{ id: string, label: string, count: number|null, href: string, hint: string, note?: string }} OverviewMetric
 * count=null — לא ניתן לחשב (למשל "ממתינים לי" בלי חשבון GitHub מקושר).
 */

/**
 * missing — סוג שלא נטען כלל ('issues' / 'prs'): המדדים שתלויים בו הם count=null ("לא זמין"), ולא 0 מטעה.
 * @param {{ issues: object[], prs: object[], viewerLogin?: string|null, queues?: object, partial?: boolean, missing?: ('issues'|'prs')[] }} input
 * @returns {{ metrics: OverviewMetric[], partial: boolean }}
 */
export function buildOverview({ issues, prs, viewerLogin = null, queues = {}, partial = false, missing = [] }) {
  const openIssues = issues.filter(openIssue)
  const openPrs = prs.filter(openPr)
  const free = buildFreeTasksModel(openIssues, { viewerLogin, queues })
  const freeTakeable = free.groups.filter((g) => FREE_TAKEABLE.has(g.id)).reduce((n, g) => n + g.count, 0)
  const untriaged = openIssues.filter((i) => i.status === 'ממתין לסיווג' || i.waitingOn === 'triage').length
  const inReview = openPrs.filter((p) => !p.draft && p.waitingOn === 'reviewer').length
  const failing = openPrs.filter((p) => !p.draft && p.ci === 'failing').length
  const conflicts = openPrs.filter((p) => !p.draft && p.mergeable === 'CONFLICTING').length
  let awaitingMe = null
  if (viewerLogin) {
    const tasks = mineTabById('issues', 'awaiting').predicate
    const review = mineTabById('prs', 'review-requested').predicate
    const fix = mineTabById('prs', 'awaiting-fix').predicate
    awaitingMe = openIssues.filter((i) => tasks(i, viewerLogin)).length + openPrs.filter((p) => review(p, viewerLogin) || fix(p, viewerLogin)).length
  }
  const metrics = [
    { id: 'untriaged', label: 'ממתינים לסיווג', count: untriaged, href: `${DEVHUB_BASE}/issues?status=${encodeURIComponent('ממתין לסיווג')}`, hint: 'איסויים פתוחים שטרם סווגו' },
    { id: 'free', label: 'משימות פנויות', count: freeTakeable, href: `${DEVHUB_BASE}/free-tasks`, hint: 'מוכנות לפיתוח, בלי מטפל, אפשר לקחת' },
    { id: 'review', label: 'ממתינים לסקירה', count: inReview, href: `${DEVHUB_BASE}/prs?waiting=reviewer`, hint: 'PR פתוחים שממתינים לסוקר' },
    { id: 'failing-ci', label: 'בדיקות נכשלות', count: failing, href: `${DEVHUB_BASE}/prs?ci=failing&prstate=open`, hint: 'PR פתוחים (לא טיוטה) שהבדיקות שלהם נכשלו' },
    {
      id: 'conflicts', label: 'עם התנגשות מיזוג', count: conflicts, href: `${DEVHUB_BASE}/prs?waiting=author`,
      hint: 'PR פתוחים (לא טיוטה) עם התנגשות', note: 'המסך שמוצג כולל גם PR שממתינים לכותב מסיבות אחרות',
    },
    {
      id: 'awaiting-me', label: 'ממתינים לי', count: awaitingMe, href: `${DEVHUB_BASE}/mine?tab=awaiting`,
      hint: 'משימות שהכדור אצלי, PR לסקירה שלי ו-PR שממתינים לתיקון שלי',
      note: viewerLogin ? 'הקישור פותח את המשימות; ה-PR נמצאים ב"ה-PRs שלי"' : 'דורש חשבון GitHub מקושר',
    },
  ]
  const DEPENDS = { untriaged: ['issues'], free: ['issues'], review: ['prs'], 'failing-ci': ['prs'], conflicts: ['prs'], 'awaiting-me': ['issues', 'prs'] }
  const gaps = metrics.map((m) => (DEPENDS[m.id].some((k) => missing.includes(k)) ? { ...m, count: null, note: 'חלק מהנתונים לא נטען' } : m))
  return { metrics: gaps, partial: partial || missing.length > 0 }
}
