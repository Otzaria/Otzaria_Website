/**
 * משימות למתחילים עם הדרכה (src/data/developers/newcomer-tasks.json): תיאור, רקע טכני, הכנת סביבה, קבצים,
 * בדיקות, תנאי קבלה ואיש קשר. הקובץ הוא צילום מתוארך; כאן כל משימה נבדקת שוב מול GitHub (קריאה בלבד).
 *
 * - עם חיבור ל-GitHub: מוצגות רק משימות שעדיין פתוחות, בלי assignee, ובמאגר שהצופה רשאי לראות.
 *   משימה שנסגרה או שויכה — לא מוצגת. כישלון בבדיקה של משימה — לא מוצגת (לא מציגים מה שלא אומת).
 * - בלי חיבור: מוצג הצילום, מסומן בתאריך הבדיקה (live:false).
 *
 * איש הקשר: רק מטבלת המתחזקים המשוערת בקטלוג (maintainersUnconfirmed — "לפי פעילות, לא רשמי");
 * בלעדיה — "מתחזק המאגר". אין כאן שמות שלא הגיעו מהטבלה.
 */
export const MAINTAINER_FALLBACK = 'מתחזק המאגר'
export { INFERRED_LABEL } from './catalog.js'

/** איש הקשר למשימה (טהור) */
export function taskContact(repo, maintainersByRepo = {}) {
  const logins = maintainersByRepo[repo] || []
  return logins.length ? { logins: [...logins], inferred: true } : { logins: [], inferred: false, label: MAINTAINER_FALLBACK }
}

/** שורת תצוגה מלאה: המשימה + הכנת הסביבה של המאגר שבו עובדים + איש הקשר + קישורים */
export function toNewcomerRow(task, data, maintainersByRepo = {}, live = null) {
  const workRepo = task.workRepo || task.repo
  return {
    ...task,
    workRepo,
    url: live?.url || `https://github.com/Otzaria/${encodeURIComponent(task.repo)}/issues/${task.number}`,
    repoUrl: `https://github.com/Otzaria/${encodeURIComponent(workRepo)}`,
    setup: data.setup?.[workRepo] || null,
    contact: taskContact(workRepo, maintainersByRepo),
    labels: live?.labels || [],
    updatedAt: live?.updatedAt || null,
  }
}

/** האם issue חי (REST) עדיין פנוי: פתוח, בלי assignee, ואינו PR */
export function isStillAvailable(issue) {
  return Boolean(issue) && issue.state === 'open' && !issue.pull_request && !(issue.assignees || []).length && !issue.assignee
}

/**
 * @param {{ data: object, maintainersByRepo?: Record<string,string[]>, github?: {rest:Function}|null, access?: {canSee:Function}|null, org?: string }} opts
 * @returns {Promise<{ rows: object[], live: boolean, verifiedAt: string, hidden: number }>}
 */
export async function loadNewcomerTasks({ data, maintainersByRepo = {}, github = null, access = null, org = 'Otzaria' }) {
  const tasks = data.tasks || []
  const verifiedAt = data._meta?.verifiedAt || null
  if (!github || !access) {
    return { rows: tasks.map((t) => toNewcomerRow(t, data, maintainersByRepo)), live: false, verifiedAt, hidden: 0 }
  }
  const checked = await Promise.all(tasks.map(async (t) => {
    try {
      if (!(await access.canSee(t.repo))) return null
      const issue = await github.rest(`/repos/${encodeURIComponent(org)}/${encodeURIComponent(t.repo)}/issues/${t.number}`)
      if (!isStillAvailable(issue)) return null
      return toNewcomerRow(t, data, maintainersByRepo, {
        url: issue.html_url,
        labels: (issue.labels || []).map((l) => (typeof l === 'string' ? l : l.name)).filter(Boolean),
        updatedAt: issue.updated_at,
      })
    } catch (error) {
      console.error('Developer hub: newcomer task check failed:', t.repo, t.number, error?.message)
      return null
    }
  }))
  const rows = checked.filter(Boolean)
  return { rows, live: true, verifiedAt, hidden: tasks.length - rows.length }
}
