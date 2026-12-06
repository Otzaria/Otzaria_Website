/**
 * טעינת כל ה-issues או ה-PR של המאגרים שהצופה רשאי לראות — לפי מאגר, עם עימוד מלא (שרת בלבד, קריאה בלבד).
 *
 * למה לא חיפוש (search): חיפוש של GitHub מחזיר עד 1,000 תוצאות, ורשימה כזו הייתה נראית שלמה כשהיא חתוכה. כאן כל מאגר
 * נקרא ב-GraphQL בעמודים של 100 עד סופו (עד maxPages), ולכל מאגר נשמרים {ok, count, truncated}. כל קיצוץ — תקרת עמודים,
 * פחות פריטים מ-totalCount, מאגר שנכשל, מגבלת קצב, תקרת פריטים כוללת — מדליק partial (וה-alias incomplete) ומוסיף סיבה
 * בעברית. אין שקט: רשימה חלקית אף פעם לא מוצגת כשלמה.
 *
 * ההרשאה נאכפת לפני הקריאה: הפונקציה מקבלת רק מאגרים שהצופה רשאי לראות ולא פונה לאף מאגר אחר. הלקוח (github.js)
 * מטמין לפי בקשה ולא לפי צופה; הסינון לפי צופה נעשה לפני שמגיעים לכאן (בחירת repos).
 */
import { describeGithubError, githubErrorInfo } from '../githubErrors.js'
import { ISSUE_NODE_FIELDS, PR_NODE_FIELDS, attachLinkedPrState, issueNodeToWorkItem, prNodesToWorkItems } from './workItems.js'

export const FETCH_DEFAULTS = Object.freeze({ concurrency: 4, maxPages: 15, maxItems: 8000, pageSize: 100 })

const ISSUES_QUERY = `query($owner:String!,$name:String!,$cursor:String,$states:[IssueState!]){repository(owner:$owner,name:$name){
 issues(first:100,after:$cursor,states:$states,orderBy:{field:UPDATED_AT,direction:DESC}){totalCount pageInfo{hasNextPage endCursor} nodes{${ISSUE_NODE_FIELDS}}}}}`
const PRS_QUERY = `query($owner:String!,$name:String!,$cursor:String,$states:[PullRequestState!]){repository(owner:$owner,name:$name){
 pullRequests(first:100,after:$cursor,states:$states,orderBy:{field:UPDATED_AT,direction:DESC}){totalCount pageInfo{hasNextPage endCursor} nodes{${PR_NODE_FIELDS}}}}}`

/** @param {'issues'|'prs'} kind @param {string} state */
export function graphqlStates(kind, state) {
  if (kind === 'issues') return { open: ['OPEN'], closed: ['CLOSED'], all: ['OPEN', 'CLOSED'] }[state] || ['OPEN']
  return { open: ['OPEN'], merged: ['MERGED'], closed: ['CLOSED'], all: ['OPEN', 'MERGED', 'CLOSED'] }[state] || ['OPEN']
}

/** כל העמודים של חיבור אחד, עד maxPages; כפילויות לפי id מוסרות; truncated כשיש עוד או כשחסרים פריטים לפי totalCount */
async function loadConnection(github, { query, owner, name, states, connection, maxPages }) {
  const nodes = []
  const seen = new Set()
  let cursor = null
  let truncated = false
  let totalCount = null
  for (let page = 1; page <= maxPages; page += 1) {
    const data = await github.graphql(query, { owner, name, cursor, states })
    const conn = data?.repository?.[connection]
    if (!conn) throw new Error('repository unavailable')
    totalCount = conn.totalCount ?? totalCount
    for (const n of conn.nodes || []) {
      if (n?.id && !seen.has(n.id)) { seen.add(n.id); nodes.push(n) }
    }
    if (!conn.pageInfo?.hasNextPage) { cursor = null; break }
    cursor = conn.pageInfo.endCursor
    if (!cursor || page === maxPages) { truncated = true; break }
  }
  if (!truncated && totalCount != null && nodes.length < totalCount) truncated = true
  return { nodes, truncated }
}

/** מריץ jobs עם מקביליות מוגבלת; מחזיר {ok, value|error} לכל אחד, באותו סדר */
async function runPool(jobs, limit, worker) {
  const results = new Array(jobs.length)
  let next = 0
  async function lane() {
    while (next < jobs.length) {
      const i = next
      next += 1
      try { results[i] = { ok: true, value: await worker(jobs[i]) } } catch (error) { results[i] = { ok: false, error } }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, lane))
  return results
}

const list = (names) => names.join(', ')

/**
 * @param {{ github: {graphql: Function}, org: string, repos: string[], descriptors: object[], kind: 'issues'|'prs',
 *   state?: string, now?: number, names?: Record<string,string>, concurrency?: number, maxPages?: number, maxItems?: number,
 *   orgVersionOf?: Function }} opts
 *   repos — רק מאגרים שהצופה רשאי לראות. descriptors — אותם מאגרים (לשם עברי, תחום ומתחזקים)
 * @returns {Promise<{ items: object[], total: number, partial: boolean, incomplete: boolean,
 *   reasons: {code:string, he:string, affectsCompleteness:boolean}[], fetchedAt: string,
 *   repos: {repo:string, ok:boolean, count:number, truncated:boolean}[] }>}
 */
export async function fetchHubItems({
  github, org, repos, descriptors, kind, state = 'open', now = Date.now(), names = {},
  concurrency = FETCH_DEFAULTS.concurrency, maxPages = FETCH_DEFAULTS.maxPages, maxItems = FETCH_DEFAULTS.maxItems, orgVersionOf,
}) {
  const fetchedAt = new Date(now).toISOString()
  const unique = [...new Set(repos)]
  const ctx = { descriptors, org, now, names, orgVersionOf }
  const primary = kind === 'issues'
    ? { query: ISSUES_QUERY, connection: 'issues', states: graphqlStates('issues', state) }
    : { query: PRS_QUERY, connection: 'pullRequests', states: graphqlStates('prs', state) }
  const openPrs = { query: PRS_QUERY, connection: 'pullRequests', states: ['OPEN'] }

  const jobs = unique.map((repo) => ({ repo, aux: false, ...primary }))
  if (kind === 'issues') for (const repo of unique) jobs.push({ repo, aux: true, ...openPrs })
  const results = await runPool(jobs, Math.max(1, concurrency), (job) => loadConnection(github, { ...job, owner: org, name: job.repo, maxPages }))

  const reasons = []
  const repoInfo = []
  const items = []
  const failed = []
  const truncatedRepos = []
  let rateLimit = null
  let capped = false

  unique.forEach((repo, i) => {
    const res = results[i]
    if (!res.ok) {
      console.error('Developer hub: repo load failed:', res.error?.message)
      failed.push(repo)
      const info = githubErrorInfo(res.error)
      if (info.kind === 'rate-limit') rateLimit = info
      repoInfo.push({ repo, ok: false, count: 0, truncated: false })
      return
    }
    let built = kind === 'issues'
      ? res.value.nodes.map((n) => issueNodeToWorkItem(n, ctx))
      : prNodesToWorkItems(res.value.nodes, ctx)
    let truncated = res.value.truncated
    if (items.length + built.length > maxItems) {
      built = built.slice(0, Math.max(0, maxItems - items.length))
      truncated = true
      capped = true
    }
    if (truncated) truncatedRepos.push(repo)
    items.push(...built)
    repoInfo.push({ repo, ok: true, count: built.length, truncated })
  })

  if (failed.length) reasons.push({ code: 'repo-failed', affectsCompleteness: true, he: `לא הצלחנו לטעון ${failed.length === 1 ? 'מאגר אחד' : `${failed.length} מאגרים`} (${list(failed)}), ולכן הרשימה חלקית.` })
  if (rateLimit) reasons.push({ code: 'rate-limit', affectsCompleteness: true, he: `${describeGithubError(rateLimit).title}. ${describeGithubError(rateLimit).description}` })
  if (truncatedRepos.length && !capped) {
    reasons.push({ code: 'truncated', affectsCompleteness: true, he: `${truncatedRepos.length === 1 ? 'במאגר' : 'במאגרים'} ${list(truncatedRepos)} יש יותר פריטים ממה שנטען (עד ${maxPages * FETCH_DEFAULTS.pageSize} פריטים למאגר), ולכן הרשימה חלקית.` })
  }
  if (capped) reasons.push({ code: 'max-items', affectsCompleteness: true, he: `נטענו ${maxItems} פריטים לכל היותר, ולכן הרשימה חלקית. צמצמו את בחירת המאגרים או את המסננים.` })

  let result = items
  if (kind === 'issues') {
    const aux = results.slice(unique.length)
    const prItems = []
    let degraded = false
    for (const res of aux) {
      if (res.ok) prItems.push(...prNodesToWorkItems(res.value.nodes, ctx))
      if (!res.ok || res.value.truncated) degraded = true
    }
    result = attachLinkedPrState(items, prItems)
    if (degraded) reasons.push({ code: 'ci-unavailable', affectsCompleteness: false, he: 'מצב הבדיקות של חלק מה-PR המקושרים לא נטען, והוא מוצג כ"לא ידוע".' })
  }

  const partial = reasons.some((r) => r.affectsCompleteness)
  return { items: result, total: result.length, partial, incomplete: partial, reasons, fetchedAt, repos: repoInfo }
}
