/**
 * השאילתות של אזור המפתחים מול GitHub (קריאה בלבד): משימות פתוחות לתרומה ותור הסקירה.
 * מקבלות את הלקוח (github.js) ואת בודק ההרשאה (visibility.js) — בבדיקות שניהם מדומים.
 */
import { repoFromApiUrl } from './github.js'
import { PR_FIELDS, toPrRow } from './prWaiting.js'
import { enrichIssues } from './issueMeta.js'
import { visibleOrgRepos } from './visibility.js'
import { createLimiter } from './concurrency.js'

export const CONTRIBUTION_LABELS = Object.freeze(['good first issue', 'help wanted'])
const MAX_SEARCH_PAGES = 3
const MAX_PR_PAGES = 2
const SEARCH_RESULT_CAP = 1000 // GitHub Search לא מחזיר יותר מ-1,000 תוצאות לשאילתה

/** issue מתוצאת חיפוש REST לשורת תצוגה */
export function toIssueRow(item) {
  return {
    repo: repoFromApiUrl(item.repository_url),
    nodeId: item.node_id || null,
    number: item.number,
    title: item.title,
    url: item.html_url,
    author: item.user?.login || null,
    labels: (item.labels || []).map((l) => (typeof l === 'string' ? l : l.name)).filter(Boolean),
    assignees: (item.assignees || []).map((a) => a.login),
    comments: item.comments ?? 0,
    createdAt: item.created_at,
    updatedAt: item.updated_at,
  }
}

/**
 * חיפוש issues (REST /search/issues), עד maxPages עמודים; PR מסוננים החוצה. עמוד 1 קובע את total_count, ושאר העמודים נטענים במקביל.
 * truncated כשיש יותר תוצאות ממה שנטען (תקרת העמודים, או תקרת 1,000 התוצאות של GitHub) וגם כש-GitHub עצמו מדווח
 * incomplete_results (חיפוש שנקטע בזמן) — כך שרשימה חלקית אף פעם לא מוצגת כשלמה.
 */
export async function searchIssues(github, q, { maxPages = MAX_SEARCH_PAGES } = {}) {
  const fetchPage = (page) => github.rest(`/search/issues?${new URLSearchParams({ q, per_page: '100', page: String(page), sort: 'updated', order: 'desc' })}`)
  const first = await fetchPage(1)
  const total = first?.total_count ?? 0
  const pagesNeeded = Math.min(maxPages, Math.ceil(Math.min(total, SEARCH_RESULT_CAP) / 100))
  const rest = pagesNeeded > 1 ? await Promise.all(Array.from({ length: pagesNeeded - 1 }, (_, i) => fetchPage(i + 2))) : []
  const rows = []
  let incomplete = false
  for (const data of [first, ...rest]) {
    const items = Array.isArray(data?.items) ? data.items : []
    rows.push(...items.filter((it) => !it.pull_request).map(toIssueRow))
    if (data?.incomplete_results) incomplete = true
  }
  return { rows, total, truncated: incomplete || total > rows.length }
}

/**
 * משימות פתוחות לתרומה: issues פתוחים בארגון עם good first issue או help wanted, בלי assignee,
 * במאגרים לא-ארכיוניים — מסוננים לפי מה שהצופה רשאי לראות.
 */
export async function fetchOpenTasks({ github, access, org, repoAreas = {} }) {
  const labels = CONTRIBUTION_LABELS.map((l) => `"${l}"`).join(',')
  const { rows, truncated } = await searchIssues(github, `org:${org} is:issue is:open no:assignee archived:false label:${labels}`)
  // ההעשרה (תחום / עדיפות / מצב) רק לפריטים שהצופה רשאי לראות
  const { rows: tasks, metaFailed } = await enrichIssues(github, await access.filter(rows), repoAreas)
  return { tasks, truncated, metaFailed }
}

/** אותו חיפוש ב-GitHub עצמו (לקישור "פתיחה ב-GitHub") */
export function openTasksGithubUrl(org) {
  const q = `is:issue is:open no:assignee archived:false org:${org} label:${CONTRIBUTION_LABELS.map((l) => `"${l}"`).join(',')}`
  return `https://github.com/issues?q=${encodeURIComponent(q)}`
}

const REPO_PRS_QUERY = `query($owner:String!,$name:String!,$cursor:String){repository(owner:$owner,name:$name){
 defaultBranchRef{name}
 pullRequests(states:OPEN,first:50,after:$cursor,orderBy:{field:UPDATED_AT,direction:DESC}){pageInfo{hasNextPage endCursor} nodes{${PR_FIELDS}}}}}`

/** Filter nested issue references per viewer without changing shared cached GitHub objects.
 * The caller must authorize the source PR before invoking this helper.
 */
export async function filterPrClosingReferences(pr, { org, access } = {}) {
  const sourceRepo = pr.repository?.name
  const refs = pr.closingIssuesReferences?.nodes || []
  const allowed = await Promise.all(refs.map(async (ref) => {
    const repo = ref.repository
    if (!org || !repo?.name || repo.owner?.login?.toLowerCase() !== org.toLowerCase()) return false
    return repo.name.toLowerCase() === sourceRepo?.toLowerCase() || Boolean(access && await access.canSee(repo.name))
  }))
  return { ...pr, closingIssuesReferences: { nodes: refs.filter((_, i) => allowed[i]) } }
}

/** כל ה-PR הפתוחים של מאגר אחד (עד 100), כשורות מסווגות */
export async function fetchRepoPrs(github, org, name, { now = Date.now(), access } = {}) {
  const prs = []
  let defaultBranch = null
  let cursor = null
  let truncated = false
  for (let page = 1; page <= MAX_PR_PAGES; page += 1) {
    const data = await github.graphql(REPO_PRS_QUERY, { owner: org, name, cursor })
    const repo = data?.repository
    if (!repo) break
    defaultBranch = repo.defaultBranchRef?.name ?? null
    prs.push(...repo.pullRequests.nodes)
    cursor = repo.pullRequests.pageInfo.hasNextPage ? repo.pullRequests.pageInfo.endCursor : null
    if (!cursor) break
    if (page === MAX_PR_PAGES) truncated = true
  }
  const heads = new Map(prs.map((pr) => [`${name}:${pr.headRefName}`, pr.number]))
  const rows = await Promise.all(prs.map(async (pr) => toPrRow(
    await filterPrClosingReferences({ ...pr, repository: pr.repository || { name } }, { org, access }),
    { defaultBranch, heads, now }
  )))
  return { rows, truncated }
}

/**
 * תור הסקירה: ה-PR הפתוחים במאגרים שהוגדרו, מסווגים (classify) — רק במאגרים שהצופה רשאי לראות.
 * מאגר שנכשל לא מפיל את כל התור: הוא מדווח ב-failedRepos.
 */
export async function fetchReviewQueue({ github, access, org, repos = [], now = Date.now() }) {
  const configured = new Set(repos.map((r) => r.toLowerCase()))
  const visible = (await visibleOrgRepos({ github, access, org })).filter((r) => !configured.size || configured.has(r.name.toLowerCase())).map((r) => r.name)
  const limit = createLimiter(6)
  const results = await Promise.allSettled(visible.map((r) => limit(() => fetchRepoPrs(github, org, r, { now, access }))))
  const rows = []
  const failedRepos = []
  const errors = []
  const truncatedRepos = []
  results.forEach((res, i) => {
    if (res.status === 'fulfilled') {
      rows.push(...res.value.rows)
      if (res.value.truncated) truncatedRepos.push(visible[i])
    } else { failedRepos.push(visible[i]); errors.push(res.reason) }
  })
  return { rows, repos: visible, failedRepos, truncatedRepos, errors }
}
