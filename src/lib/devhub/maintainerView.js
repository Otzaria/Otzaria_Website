/**
 * תצוגת המתחזק (מפרט הבעלים §12): למתחזק — המאגרים שלו, דיווחים חדשים, פריטים שממתינים להבהרה, PR שממתינים
 * לסקירה שלו, PR שממתינים לתיקון של הכותב, PR עם בדיקות שנכשלו, PR שאולי מוכנים למיזוג, ותלויות בין מאגרים.
 * קריאה בלבד מ-GitHub, מסונן לפי מה שהצופה רשאי לראות (visibility.js).
 *
 * "המאגרים שלו": עד שתתפרסם טבלת ההרשאות הרשמית (OA-02), האחריות מוסקת מפעילות (maintainersUnconfirmed
 * בקטלוג) ומוצגת תמיד עם התווית INFERRED_LABEL ("לפי פעילות, לא רשמי") — לעולם לא כרשמית.
 */
import { withMeta, issueMetaFromNode } from './issueMeta.js'
import { fetchRepoPrs } from './githubQueries.js'
import { boardFor } from './projectBoards.js'
import { AREA_FIELD, STATUS_AWAITING_INFO, STATUS_FIELD, WAITING_FIELD } from './projectFields.js'
import { GITHUB_LOGIN_RE } from './visibility.js'

export const NEW_REPORT_DAYS = 14
const DAY_MS = 864e5
const sameLogin = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase()

/** כל המתחזקים המשוערים בקטלוג, עם המאגרים שלהם — מהרבים לפחות */
export function maintainerDirectory(repos) {
  const map = new Map()
  for (const r of repos) {
    for (const login of r.maintainersUnconfirmed || []) {
      const e = map.get(login.toLowerCase()) || { login, repos: [] }
      e.repos.push(r.repo)
      map.set(login.toLowerCase(), e)
    }
  }
  return [...map.values()].sort((a, b) => b.repos.length - a.repos.length || a.login.localeCompare(b.login))
}

/** המאגרים שהקטלוג משייך (בהערכה) למתחזק */
export function maintainerRepos(repos, login) {
  return repos.filter((r) => (r.maintainersUnconfirmed || []).some((m) => sameLogin(m, login))).map((r) => r.repo)
}

/** התלויות שנוגעות במאגרים: יוצאות (המאגר שלו תלוי באחר) ונכנסות (אחר תלוי בשלו) */
export function dependenciesFor(deps, repoNames) {
  const mine = new Set(repoNames.map((r) => r.toLowerCase()))
  return {
    outgoing: deps.filter((d) => mine.has(d.from.toLowerCase()) && !mine.has(d.to.toLowerCase())),
    incoming: deps.filter((d) => mine.has(d.to.toLowerCase()) && !mine.has(d.from.toLowerCase())),
    internal: deps.filter((d) => mine.has(d.from.toLowerCase()) && mine.has(d.to.toLowerCase())),
  }
}

const ISSUE_NODE = `... on Issue{id number title url createdAt updatedAt author{login} repository{name}
 labels(first:15){nodes{name}} assignees(first:5){nodes{login}} comments{totalCount}
 projectItems(first:10){nodes{id project{id number owner{... on Organization{login}}}
  status:fieldValueByName(name:"${STATUS_FIELD}"){... on ProjectV2ItemFieldSingleSelectValue{name optionId}}
  area:fieldValueByName(name:"${AREA_FIELD}"){... on ProjectV2ItemFieldSingleSelectValue{name optionId}}
  waiting:fieldValueByName(name:"${WAITING_FIELD}"){... on ProjectV2ItemFieldSingleSelectValue{name}}}}
 issueFieldValues(first:10){nodes{... on IssueFieldSingleSelectValue{name optionId field{... on IssueFieldSingleSelect{id name}}}}}}`

export const MAINTAINER_ISSUES_QUERY = `query($recent:String!,$question:String!,$board:String!){
 recent:search(type:ISSUE,query:$recent,first:50){issueCount nodes{${ISSUE_NODE}}}
 question:search(type:ISSUE,query:$question,first:30){issueCount nodes{${ISSUE_NODE}}}
 board:search(type:ISSUE,query:$board,first:100){issueCount nodes{${ISSUE_NODE}}}}`

/** issue מתוצאת חיפוש GraphQL (ISSUE_NODE) לשורת תצוגה, כולל שדות לוח העבודה */
export function toSearchIssueRow(node, repoAreas = {}) {
  const meta = issueMetaFromNode(node)
  const item = (node.projectItems?.nodes || []).find((n) => n?.id === meta.projectItemId)
  const row = {
    repo: node.repository?.name || null,
    nodeId: node.id,
    number: node.number,
    title: node.title,
    url: node.url,
    author: node.author?.login || null,
    labels: (node.labels?.nodes || []).map((l) => l.name),
    assignees: (node.assignees?.nodes || []).map((a) => a.login),
    comments: node.comments?.totalCount ?? 0,
    createdAt: node.createdAt,
    updatedAt: node.updatedAt,
    waiting: item?.waiting?.name ?? null,
  }
  return withMeta(row, meta, repoAreas)
}

/** האם issue ממתין להבהרה: Status "ממתין למידע", "ממתין: מדווח" בלוח, או התווית question */
export const awaitingInfo = (row) => row.status === STATUS_AWAITING_INFO || row.waiting === 'מדווח' || row.labels.includes('question')

/** חלוקת issues לסלים (טהור): דיווחים חדשים (NEW_REPORT_DAYS ימים, בלי assignee) וממתינים להבהרה */
export function bucketIssues(rows, { now = Date.now(), days = NEW_REPORT_DAYS } = {}) {
  const since = now - days * DAY_MS
  const seen = new Set()
  const unique = rows.filter((r) => { const k = `${r.repo}#${r.number}`; if (seen.has(k)) return false; seen.add(k); return true })
  return {
    newReports: unique.filter((r) => Date.parse(r.createdAt) >= since && !r.assignees.length && !awaitingInfo(r)),
    awaitingInfo: unique.filter(awaitingInfo),
  }
}

/**
 * חלוקת PR לסלים (טהור; PR אוטומטיים לא נכללים). awaitingReview — ממתינים למתחזק: שבהם התבקשה סקירה ממנו,
 * או שלא התבקשה סקירה מאף אחד (inferred:true — משויך אליו רק לפי האחריות המשוערת על המאגר).
 */
export function bucketPrs(rows, login) {
  const human = rows.filter((r) => !r.automated)
  return {
    awaitingReview: human.filter((r) => r.waitingOn === 'maintainer' && (!r.reviewRequested.length || r.reviewRequested.some((x) => sameLogin(x, login))))
      .map((r) => ({ ...r, inferred: !r.reviewRequested.some((x) => sameLogin(x, login)) })),
    awaitingAuthor: human.filter((r) => !r.draft && (r.reviewDecision === 'CHANGES_REQUESTED' || r.mergeable === 'CONFLICTING')),
    failingChecks: human.filter((r) => !r.draft && r.ci === 'failing'),
    readyToMerge: human.filter((r) => r.waitingOn === 'ready-to-merge'),
  }
}

const dayString = (ms) => new Date(ms).toISOString().slice(0, 10)

/** issues של מאגר אחד: חדשים, עם question, ועל לוח העבודה (לסינון "ממתין למידע") */
export async function fetchRepoIssues(github, org, repo, { now = Date.now(), repoAreas = {} } = {}) {
  const base = `repo:${org}/${repo} is:issue is:open`
  const data = await github.graphql(MAINTAINER_ISSUES_QUERY, {
    recent: `${base} created:>=${dayString(now - NEW_REPORT_DAYS * DAY_MS)} sort:created-desc`,
    question: `${base} label:question sort:updated-desc`,
    board: `${base} project:${org}/${boardFor('issue').number} sort:updated-desc`,
  })
  const nodes = ['recent', 'question', 'board'].flatMap((k) => data?.[k]?.nodes || []).filter((n) => n?.number)
  const truncated = ['recent', 'question', 'board'].some((k) => (data?.[k]?.issueCount ?? 0) > (data?.[k]?.nodes?.length ?? 0))
  return { rows: nodes.map((n) => toSearchIssueRow(n, repoAreas)), truncated }
}

/**
 * @param {{ github, access, org: string, login: string, repos: string[], now?: number, repoAreas?: Record<string,string> }} opts
 * repos — המאגרים שבאחריות (משוערת) של המתחזק; רק מה שהצופה רשאי לראות נטען.
 */
export async function fetchMaintainerView({ github, access, org, login, repos, now = Date.now(), repoAreas = {} }) {
  if (typeof login !== 'string' || !GITHUB_LOGIN_RE.test(login)) throw new Error('invalid GitHub login')
  const seen = await Promise.all(repos.map((r) => access.canSee(r)))
  const visible = repos.filter((_, i) => seen[i])
  const results = await Promise.allSettled(visible.map(async (r) => {
    const [issues, prs] = await Promise.all([fetchRepoIssues(github, org, r, { now, repoAreas }), fetchRepoPrs(github, org, r, { now, access })])
    return { issues, prs }
  }))
  const issueRows = []
  const prRows = []
  const failedRepos = []
  const errors = []
  let truncated = false
  results.forEach((res, i) => {
    if (res.status === 'fulfilled') {
      issueRows.push(...res.value.issues.rows)
      prRows.push(...res.value.prs.rows)
      truncated ||= res.value.issues.truncated || res.value.prs.truncated
    } else { failedRepos.push(visible[i]); errors.push(res.reason) }
  })
  return { repos: visible, failedRepos, errors, truncated, ...bucketIssues(issueRows, { now }), ...bucketPrs(prRows, login) }
}
