/**
 * "שלי" באזור המפתחים: המשימות שמשויכות לצופה, ה-PR שפתח, וה-PR שממתינים לסקירה שלו — לפי חשבון
 * ה-GitHub המקושר (identity.js; עד מיזוג #324 אין חשבון מקושר ולכן הלשונית מציגה הסבר בלבד).
 * קריאה בלבד; מסונן לפי מה שהצופה רשאי לראות (visibility.js).
 */
import { filterPrClosingReferences, searchIssues } from './githubQueries.js'
import { enrichIssues } from './issueMeta.js'
import { PR_FIELDS, toPrRow } from './prWaiting.js'
import { GITHUB_LOGIN_RE } from './visibility.js'

const PR_SEARCH = `query($q:String!){search(type:ISSUE,query:$q,first:50){issueCount nodes{... on PullRequest{${PR_FIELDS}}}}}`

function assertLogin(login) {
  // login נכנס לשאילתת החיפוש — רק תווים חוקיים של שם משתמש ב-GitHub
  if (typeof login !== 'string' || !GITHUB_LOGIN_RE.test(login)) throw new Error('invalid GitHub login')
}

/** issues פתוחים בארגון שמשויכים לצופה */
export async function fetchMyTasks({ github, access, org, login, repoAreas = {} }) {
  assertLogin(login)
  const { rows, truncated } = await searchIssues(github, `org:${org} is:issue is:open archived:false assignee:${login}`)
  const { rows: tasks, metaFailed } = await enrichIssues(github, await access.filter(rows), repoAreas)
  return { tasks, truncated, metaFailed }
}

async function searchPrs(github, q, { access, org, now }) {
  const data = await github.graphql(PR_SEARCH, { q })
  const nodes = (data?.search?.nodes || []).filter((n) => n?.number)
  const visible = await access.filter(nodes, (pr) => pr.repository?.name)
  const rows = await Promise.all(visible.map(async (pr) => toPrRow(
    await filterPrClosingReferences(pr, { access, org }), { now }
  )))
  return { rows, truncated: (data?.search?.issueCount ?? 0) > nodes.length }
}

/** ה-PR הפתוחים שהצופה פתח, וה-PR שבהם התבקשה סקירה ממנו — מסווגים (classify) */
export async function fetchMyPrs({ github, access, org, login, now = Date.now() }) {
  assertLogin(login)
  const [authored, reviewing] = await Promise.all([
    searchPrs(github, `org:${org} is:pr is:open archived:false author:${login}`, { access, org, now }),
    searchPrs(github, `org:${org} is:pr is:open archived:false review-requested:${login}`, { access, org, now }),
  ])
  return {
    authored: authored.rows,
    reviewing: reviewing.rows,
    truncated: authored.truncated || reviewing.truncated,
  }
}
