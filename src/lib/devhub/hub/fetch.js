/**
 * טעינת כל ה-issues או ה-PR של המאגרים שהצופה רשאי לראות — לפי מאגר, עם עימוד מלא (שרת בלבד, קריאה בלבד).
 *
 * למה לא חיפוש (search): חיפוש של GitHub מחזיר עד 1,000 תוצאות, ורשימה כזו הייתה נראית שלמה כשהיא חתוכה. כאן כל מאגר
 * נקרא ב-GraphQL בעמודים של 100 עד סופו (עד maxPages), ולכל מאגר נשמרים {ok, count, truncated}. כל קיצוץ — תקרת עמודים,
 * פחות פריטים מ-totalCount, מאגר שנכשל, מגבלת קצב, תקרת פריטים כוללת, טעינה מדורגת שעוד לא הסתיימה — מדליק partial
 * (וה-alias incomplete) ומוסיף סיבה בעברית (reasons.js). אין שקט: רשימה חלקית אף פעם לא מוצגת כשלמה.
 *
 * ביצועים (§44):
 *  - מקביליות מוגבלת (FETCH_DEFAULTS.concurrency) על המאגרים, בלי חסם בין שלבים.
 *  - בלי N+1: ה-PR הפתוחים של מאגר (למצב ה-CI של PR מקושר) נטענים רק למאגר שיש בו issue עם PR פתוח מקושר, ובמצב מדורג
 *    רק אחרי התוכן הראשוני (fetchCiStates), בבקשה נפרדת.
 *  - שאילתות מאוגדות (alias): עד BATCH_DEFAULT מאגרים בבקשה אחת במצב מדורג.
 *  - טעינה מדורגת: עם stage — עמוד קטן אחד לכל מאגר (תוכן ראשוני מהיר) ו-continuation להמשך; resume ממשיך מהסמנים.
 *
 * ההרשאה נאכפת לפני הקריאה: הפונקציה מקבלת רק מאגרים שהצופה רשאי לראות ולא פונה לאף מאגר אחר. הלקוח (github.js)
 * מטמין לפי בקשה ולא לפי צופה; הסינון לפי צופה נעשה לפני שמגיעים לכאן (בחירת repos / בדיקת resume ב-loader.js).
 */
import { githubErrorInfo } from '../githubErrors.js'
import { chunk, settleLimit } from '../concurrency.js'
import { buildReasons } from './reasons.js'
import { ISSUE_NODE_FIELDS, PR_NODE_FIELDS, attachLinkedPrState, issueNodeToWorkItem, prNodesToWorkItems } from './workItems.js'

// concurrency 10: מגבלת GitHub המשנית היא 100 בקשות מקבילות; 4 הישן היה צוואר הבקבוק של הטעינה הקרה (§44)
export const FETCH_DEFAULTS = Object.freeze({ concurrency: 10, maxPages: 15, maxItems: 8000, pageSize: 100 })
// שאילתה מאוגדת של עד 5 מאגרים (alias): כל בקשה ל-GitHub כרוכה בעלות קבועה, ולכן פחות בקשות = טעינה קרה מהירה יותר
export const BATCH_DEFAULT = 5
/** טעינה מדורגת: השלב הראשון — עמוד אחד קטן לכל מאגר; בקשות ההמשך — עד pages עמודים מלאים לכל מאגר בכל בקשה */
export const STAGE_DEFAULTS = Object.freeze({ first: { pages: 1, first: 30 }, more: { pages: 3, first: 100 } })

const ISSUES_QUERY = `query($owner:String!,$name:String!,$cursor:String,$states:[IssueState!],$first:Int!){repository(owner:$owner,name:$name){
 issues(first:$first,after:$cursor,states:$states,orderBy:{field:UPDATED_AT,direction:DESC}){totalCount pageInfo{hasNextPage endCursor} nodes{${ISSUE_NODE_FIELDS}}}}}`
const PRS_QUERY = `query($owner:String!,$name:String!,$cursor:String,$states:[PullRequestState!],$first:Int!){repository(owner:$owner,name:$name){
 pullRequests(first:$first,after:$cursor,states:$states,orderBy:{field:UPDATED_AT,direction:DESC}){totalCount pageInfo{hasNextPage endCursor} nodes{${PR_NODE_FIELDS}}}}}`

/** @param {'issues'|'prs'} kind @param {string} state */
export function graphqlStates(kind, state) {
  if (kind === 'issues') return { open: ['OPEN'], closed: ['CLOSED'], all: ['OPEN', 'CLOSED'] }[state] || ['OPEN']
  return { open: ['OPEN'], merged: ['MERGED'], closed: ['CLOSED'], all: ['OPEN', 'MERGED', 'CLOSED'] }[state] || ['OPEN']
}


/** שאילתה מאוגדת: n מאגרים בבקשה אחת (alias r0..rN), כל אחד עם הסמן שלו. מאגר בודד משתמש בשאילתה הרגילה (ללא alias) */
function batchQuery(kind, n) {
  const connection = kind === 'issues' ? 'issues' : 'pullRequests'
  const stateType = kind === 'issues' ? '[IssueState!]' : '[PullRequestState!]'
  const fields = kind === 'issues' ? ISSUE_NODE_FIELDS : PR_NODE_FIELDS
  const vars = ['$owner:String!', `$states:${stateType}`, '$first:Int!']
  const body = []
  for (let i = 0; i < n; i += 1) {
    vars.push(`$n${i}:String!`, `$c${i}:String`)
    body.push(`r${i}:repository(owner:$owner,name:$n${i}){${connection}(first:$first,after:$c${i},states:$states,orderBy:{field:UPDATED_AT,direction:DESC}){totalCount pageInfo{hasNextPage endCursor} nodes{${fields}}}}`)
  }
  return `query(${vars.join(',')}){\n${body.join('\n')}}`
}

const newState = (e) => ({ repo: e.repo, cursor: e.cursor ?? null, pages: e.pages ?? 0, start: e.pages ?? 0, nodes: [], seen: new Set(), truncated: false, next: null, totalCount: null, done: false, error: null })

/** קולט עמוד אחד של חיבור לתוך מצב המאגר; last — זה העמוד האחרון בתקציב הבקשה */
function absorb(s, conn, { maxPages, last }) {
  s.pages += 1
  s.totalCount = conn.totalCount ?? s.totalCount
  for (const node of conn.nodes || []) {
    if (node?.id && !s.seen.has(node.id)) { s.seen.add(node.id); s.nodes.push(node) }
  }
  if (!conn.pageInfo?.hasNextPage) { s.cursor = null; s.done = true; return }
  s.cursor = conn.pageInfo.endCursor
  if (!s.cursor || s.pages >= maxPages) { s.truncated = true; s.done = true; return }
  if (last) { s.next = s.cursor; s.done = true }
}

function result(s) {
  // אימות מול totalCount רק כשהחיבור נטען כולו בבקשה אחת מההתחלה; בהמשכים הלקוח משווה את הפריטים הייחודיים שנצברו (progressive.js)
  const short = !s.truncated && !s.next && s.start === 0 && s.totalCount != null && s.nodes.length < s.totalCount
  return { nodes: s.nodes, truncated: s.truncated || short, next: s.next, pages: s.pages, totalCount: s.totalCount }
}

/** מאגר בודד, עד pageBudget עמודים (בשאילתה הרגילה). ממשיך מהמצב s */
async function loadSingle(github, s, { query, connection, owner, states, maxPages, pageBudget, first }) {
  for (let n = s.pages - s.start; n < pageBudget && !s.done; n += 1) {
    if (s.pages >= maxPages) { s.truncated = true; s.done = true; break }
    const data = await github.graphql(query, { owner, name: s.repo, cursor: s.cursor, states, first })
    const conn = data?.repository?.[connection]
    if (!conn) throw new Error('repository unavailable')
    absorb(s, conn, { maxPages, last: n === pageBudget - 1 })
  }
}

/**
 * קבוצת מאגרים (עד batchSize) שנטענים יחד בשאילתה מאוגדת אחת לכל עמוד — פחות בקשות (כל בקשה כרוכה בעלות קבועה).
 * כישלון של הבקשה המאוגדת (מאגר אחד שהשאילתה עליו נכשלת, שגיאת שרת) → כל מאגר נטען לבד, כך שרק הכושל מסומן ככושל;
 * מגבלת קצב — כל הקבוצה נכשלת (אין טעם לנסות שוב). מחזיר {ok, value|error} לכל מאגר, באותו סדר.
 */
async function loadGroup(github, group, { kind, owner, states, maxPages, pageBudget, first }) {
  const query = kind === 'issues' ? ISSUES_QUERY : PRS_QUERY
  const connection = kind === 'issues' ? 'issues' : 'pullRequests'
  const common = { query, connection, owner, states, maxPages, pageBudget, first }
  const st = group.map(newState)
  const fallback = async (list) => {
    // The group already occupies one concurrency slot (possibly shared with CI loads).
    // Expanding it with Promise.all would multiply the request limit by batchSize.
    for (const s of list) {
      try { await loadSingle(github, s, common) } catch (error) { s.error = error; s.done = true }
    }
  }
  if (st.length === 1) await fallback(st)
  else {
    for (let n = 0; n < pageBudget; n += 1) {
      for (const s of st) if (!s.done && s.pages >= maxPages) { s.truncated = true; s.done = true }
      const active = st.filter((s) => !s.done)
      if (!active.length) break
      const variables = { owner, states, first }
      active.forEach((s, i) => { variables[`n${i}`] = s.repo; variables[`c${i}`] = s.cursor })
      let data
      try {
        data = await github.graphql(batchQuery(kind, active.length), variables)
      } catch (error) {
        if (githubErrorInfo(error).kind === 'rate-limit') { for (const s of active) { s.error = error; s.done = true } } else await fallback(active)
        break
      }
      active.forEach((s, i) => {
        const conn = data?.[`r${i}`]?.[connection]
        if (!conn) { s.error = new Error('repository unavailable'); s.done = true; return }
        absorb(s, conn, { maxPages, last: n === pageBudget - 1 })
      })
    }
  }
  return st.map((s) => (s.error ? { ok: false, error: s.error } : { ok: true, value: result(s) }))
}

/** קבוצות מאגרים במקביליות מוגבלת; מחזיר {ok, value|error} לכל מאגר, באותו סדר */
async function loadRepos(github, entries, { batchSize, concurrency, limiter = null, ...rest }) {
  // גודל הקבוצה מותאם כך שלא יישארו פחות קבוצות מ-concurrency: איחוד שאילתות לא יקטין את המקביליות
  const size = Math.max(1, Math.min(batchSize, Math.ceil(entries.length / Math.max(1, concurrency))))
  const groups = chunk(entries, size)
  const settled = await settleLimit(groups, limiter ? groups.length : Math.max(1, concurrency), (g) => (limiter ? limiter(() => loadGroup(github, g, rest)) : loadGroup(github, g, rest)))
  return settled.flatMap((r, i) => (r.ok ? r.value : groups[i].map(() => ({ ok: false, error: r.error }))))
}

const lower = (s) => String(s || '').toLowerCase()
const isOpenLinked = (p) => p && lower(p.state) === 'open' && !p.merged

/** שמות המאגרים של PR פתוחים מקושרים בצמתי issue (למאגרים הנראים בלבד) — מהם נטען מצב ה-CI */
function ciReposOf(nodes, visible) {
  const out = new Set()
  for (const node of nodes) {
    for (const p of node.closedByPullRequestsReferences?.nodes || []) {
      const name = p?.repository?.name
      if (isOpenLinked(p) && name && visible.has(lower(name))) out.add(visible.get(lower(name)))
    }
  }
  return [...out]
}

/**
 * מצב ה-CI של ה-PR הפתוחים במאגרים נתונים (לקישור issue ל-PR): רשימה צרה {key, ci, draft} שמוחלת על issues דרך attachLinkedPrState.
 * נטען כולו (עד maxPages) ובמאוגד. degraded — מאגר שנכשל או נחתך: ה-CI שלו "לא ידוע" ואינו משפיע על שלמות הרשימה.
 * ההרשאה על המאגרים נאכפת אצל הקורא (loader.js).
 */
export async function fetchCiStates({ github, org, repos, descriptors = [], now = Date.now(), concurrency = FETCH_DEFAULTS.concurrency, maxPages = FETCH_DEFAULTS.maxPages, batchSize = BATCH_DEFAULT, limiter = null }) {
  const entries = [...new Set(repos)].map((repo) => ({ repo, cursor: null, pages: 0 }))
  const results = await loadRepos(github, entries, { kind: 'prs', owner: org, states: ['OPEN'], maxPages, pageBudget: Infinity, first: FETCH_DEFAULTS.pageSize, batchSize, concurrency, limiter })
  let degraded = false
  const nodes = []
  results.forEach((r) => {
    if (!r.ok) { degraded = true; console.error('Developer hub: CI state load failed:', r.error?.message); return }
    if (r.value.truncated) degraded = true
    nodes.push(...r.value.nodes)
  })
  const prs = prNodesToWorkItems(nodes, { descriptors, org, now }).map((p) => ({ key: p.key, ci: p.ci, draft: p.draft }))
  return { prs, degraded }
}

/**
 * @param {{ github: {graphql: Function}, org: string, repos: string[], descriptors: object[], kind: 'issues'|'prs',
 *   state?: string, now?: number, names?: Record<string,string>, concurrency?: number, maxPages?: number, maxItems?: number,
 *   orgVersionOf?: Function, stage?: {pages: number, first?: number}|null, resume?: {repo:string, cursor:string, pages:number}[]|null,
 *   loaded?: number, batchSize?: number }} opts
 *   repos — רק מאגרים שהצופה רשאי לראות. descriptors — אותם מאגרים (לשם עברי, תחום ומתחזקים).
 *   stage — טעינה מדורגת: עד stage.pages עמודים (בגודל stage.first) לכל מאגר, ואז continuation. בלי stage — כל העמודים.
 *     במצב מדורג מצב ה-CI של PR מקושרים אינו נטען כאן (ciRepos — הלקוח מבקש אותו בנפרד דרך fetchCiStates).
 *   resume — המשך מסמנים של שלב קודם (במקום repos). loaded — כמה פריטים כבר נמסרו בשלבים קודמים (לתקרת הפריטים).
 *   batchSize — מקסימום מאגרים בשאילתה אחת (ברירת מחדל: 1 בלי stage, BATCH_DEFAULT במצב מדורג); בפועל קטן יותר כשיש מעט מאגרים.
 *   limiter — מגביל מקביליות משותף (createLimiter) כשכמה טעינות רצות יחד בבקשה אחת.
 * @returns {Promise<{ items: object[], total: number, partial: boolean, incomplete: boolean,
 *   reasons: {code:string, he:string, affectsCompleteness:boolean}[], fetchedAt: string,
 *   repos: {repo:string, ok:boolean, count:number, truncated:boolean, failKind?:string, resetAt?:number}[],
 *   continuation: {repo:string, cursor:string, pages:number}[]|null, totals: Record<string,number>, ciRepos: string[],
 *   ciDegraded: boolean, capped: boolean }>}
 */
export async function fetchHubItems({
  github, org, repos, descriptors, kind, state = 'open', now = Date.now(), names = {},
  concurrency = FETCH_DEFAULTS.concurrency, maxPages = FETCH_DEFAULTS.maxPages, maxItems = FETCH_DEFAULTS.maxItems, orgVersionOf,
  stage = null, resume = null, loaded = 0, batchSize = stage ? BATCH_DEFAULT : 1, limiter = null,
}) {
  const fetchedAt = new Date(now).toISOString()
  const ctx = { descriptors, org, now, names, orgVersionOf }
  const entries = resume
    ? [...new Map(resume.map((e) => [e.repo, { repo: e.repo, cursor: e.cursor, pages: e.pages }])).values()]
    : [...new Set(repos)].map((repo) => ({ repo, cursor: null, pages: 0 }))
  const results = await loadRepos(github, entries, {
    kind, owner: org, states: graphqlStates(kind, state), maxPages, pageBudget: stage?.pages ?? Infinity, first: stage?.first ?? FETCH_DEFAULTS.pageSize, batchSize, concurrency, limiter,
  })

  const repoInfo = []
  const items = []
  const continuation = []
  const totals = {}
  const rawIssueNodes = []
  let capped = false
  entries.forEach((e, i) => {
    const res = results[i]
    if (!res.ok) {
      console.error('Developer hub: repo load failed:', res.error?.message)
      const info = githubErrorInfo(res.error)
      const fail = { repo: e.repo, ok: false, count: 0, truncated: false, failKind: info.kind }
      if (info.resetAt) fail.resetAt = info.resetAt
      repoInfo.push(fail)
      return
    }
    const main = res.value
    if (main.totalCount != null) totals[e.repo] = main.totalCount
    let nodes = main.nodes
    let built
    let truncated = main.truncated
    if (loaded + items.length + nodes.length > maxItems) {
      nodes = nodes.slice(0, Math.max(0, maxItems - loaded - items.length))
      truncated = true
      capped = true
    } else if (main.next) {
      continuation.push({ repo: e.repo, cursor: main.next, pages: main.pages })
    }
    if (kind === 'issues') { rawIssueNodes.push(...nodes); built = nodes.map((n) => issueNodeToWorkItem(n, ctx)) } else built = prNodesToWorkItems(nodes, ctx)
    items.push(...built)
    repoInfo.push({ repo: e.repo, ok: true, count: built.length, truncated })
  })

  // מצב ה-CI של PR מקושרים: במצב מדורג — רק מסמנים אילו מאגרים צריכים (הלקוח מבקש בנפרד, בלי לעכב את התוכן הראשוני);
  // אחרת — נטען כאן, רק למאגרים שיש בהם issue עם PR פתוח מקושר (לא שאילתה לכל מאגר)
  let result = items
  let ciDegraded = false
  let ciRepos = []
  if (kind === 'issues') {
    const loadable = new Map((repos || []).map((r) => [lower(r), r]))
    ciRepos = ciReposOf(rawIssueNodes, loadable)
    if (!stage && ciRepos.length) {
      const ci = await fetchCiStates({ github, org, repos: ciRepos, descriptors, now, concurrency, maxPages, batchSize, limiter })
      result = attachLinkedPrState(items, ci.prs)
      ciDegraded = ci.degraded
      ciRepos = []
    }
  }

  const pending = continuation.length
  const { reasons, partial } = buildReasons({ repos: repoInfo, maxPages, maxItems, capped, ciDegraded, pending })
  return {
    items: result, total: result.length, partial, incomplete: partial, reasons, fetchedAt, repos: repoInfo,
    continuation: pending ? continuation : null, totals, ciRepos, ciDegraded, capped,
  }
}
