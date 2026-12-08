/**
 * מה הצופה רשאי לראות מנתוני GitHub של אזור המפתחים.
 *
 * הטוקן של האתר עשוי לראות גם מאגרים פרטיים של הארגון. לכן כל פריט (issue, PR) עובר כאן לפני הצגה:
 *   - מאגר ציבורי של הארגון — מוצג לכל צופה מחובר.
 *   - מאגר פרטי — רק כשלצופה יש חשבון GitHub מקושר (identity.js) ולחשבון הזה יש הרשאה במאגר,
 *     לפי GET /repos/{org}/{repo}/collaborators/{login}/permission.
 *   - בלי חשבון מקושר — מאגרים ציבוריים בלבד.
 *   - חלון עדכניות: תשובות GitHub (כולל בדיקת ההרשאה של הצופה) נשמרות במטמון השרת עד 60 שניות
 *     (DEVHUB_CACHE_TTL_MS ב-github.js), ולכן שלילת הרשאה במאגר פרטי תחול על האזור עד דקה אחרי השינוי ב-GitHub.
 *   - מאגר שאינו ברשימת מאגרי הארגון (או שהרשימה לא נטענה) — לא מוצג.
 */
const READ_PERMISSIONS = new Set(['admin', 'maintain', 'write', 'triage', 'read'])
export const GITHUB_LOGIN_RE = /^[A-Za-z0-9-]{1,39}$/
const MAX_REPO_PAGES = 5

/** מפה: שם המאגר באותיות קטנות → {name, private, archived} */
export async function orgRepoIndex(github, org) {
  const index = new Map()
  for (let page = 1; page <= MAX_REPO_PAGES; page += 1) {
    const batch = await github.rest(`/orgs/${encodeURIComponent(org)}/repos?type=all&per_page=100&page=${page}`)
    if (!Array.isArray(batch)) break
    for (const r of batch) index.set(String(r.name).toLowerCase(), { name: r.name, private: Boolean(r.private), archived: Boolean(r.archived) })
    if (batch.length < 100) break
  }
  return index
}

/**
 * @param {{ github: {rest:Function, restStatus:Function}, org: string, login?: string|null }} opts
 * login — החשבון המקושר של הצופה (או null). login לא תקין נחשב כאין.
 */
export function createRepoAccess({ github, org, login = null }) {
  const viewer = typeof login === 'string' && GITHUB_LOGIN_RE.test(login) ? login : null
  let indexPromise = null
  const decisions = new Map()

  async function decide(repo) {
    indexPromise ??= orgRepoIndex(github, org)
    const info = (await indexPromise).get(String(repo || '').toLowerCase())
    if (!info) return false
    if (!info.private) return true
    if (!viewer) return false
    const r = await github.restStatus(`/repos/${encodeURIComponent(org)}/${encodeURIComponent(info.name)}/collaborators/${encodeURIComponent(viewer)}/permission`)
    return r.status === 200 && READ_PERMISSIONS.has(r.data?.permission)
  }

  /** האם הצופה רשאי לראות את המאגר (נשמר לכל אורך הבקשה) */
  function canSee(repo) {
    const key = String(repo || '').toLowerCase()
    if (!decisions.has(key)) decisions.set(key, decide(repo))
    return decisions.get(key)
  }

  /** רק הפריטים שהצופה רשאי לראות, באותו סדר */
  async function filter(items, repoOf = (x) => x.repo) {
    const flags = await Promise.all(items.map((it) => canSee(repoOf(it))))
    return items.filter((_, i) => flags[i])
  }

  return { canSee, filter, viewer }
}
