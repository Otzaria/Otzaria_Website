/**
 * ארגון GitHub מדומה לבדיקות עומס וביצועים של אזור המפתחים: ~83 מאגרים, אלפי issues ו-PR, ו-fetch שמדמה את
 * ה-API (REST + GraphQL, כולל שאילתות מאוגדות עם alias לכמה מאגרים) עם השהיה לפי גודל התשובה.
 * דטרמיניסטי (PRNG עם seed). לבדיקות ולמדידות בלבד — לא מיובא מקוד production, ומסרב לפעול ב-production.
 *
 * מודל ההשהיה (הנחה, לא מדידה של GitHub אמיתי): baseMs + perNodeMs × מספר הצמתים בתשובה + jitter.
 * ברירות המחדל נבחרו כך שהקוד הישן (מקביליות 4, שאילתה לכל מאגר) יפיק זמני טעינה קרים של כ-9-17 שניות,
 * כפי שנמדד בבדיקות הקודמות (מפרט §44).
 */
import { readFileSync } from 'node:fs'

export function createRng(seed = 1) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * @param {{ catalogRepos?: {repo:string}[], seed?: number, totalRepos?: number, privateRepos?: number, archivedRepos?: number,
 *   openIssues?: number, closedIssues?: number, openPrs?: number, mergedPrs?: number }} [opts]
 */
export function buildMockOrg({
  catalogRepos = [], seed = 7, totalRepos = 83, privateRepos = 10, archivedRepos = 8,
  openIssues = 3000, closedIssues = 5000, openPrs = 350, mergedPrs = 2400,
} = {}) {
  if (process.env.NODE_ENV === 'production') throw new Error('mockOrg is test-only and must not run in production')
  const rng = createRng(seed)
  const names = catalogRepos.map((r) => r.repo)
  for (let i = 0; names.length < totalRepos; i += 1) names.push(`extra-repo-${String(i).padStart(2, '0')}`)
  names.length = totalRepos
  // התפלגות מוטה (Zipf): כמה מאגרים כבדים (המאגרים המרכזיים קודם), זנב ארוך של מאגרים קטנים
  const heavyFirst = ['otzaria', 'otzaria-library', 'Otzaria_Website', 'OtzariaLinker']
  const shuffled = names.filter((n) => !heavyFirst.includes(n)).sort(() => rng() - 0.5)
  names.splice(0, names.length, ...heavyFirst.filter((n) => names.includes(n)), ...shuffled)
  const forks = new Set(catalogRepos.filter((r) => r.kind === 'Fork').map((r) => r.repo))
  const weights = names.map((n, i) => (forks.has(n) ? 0.02 : 1) / (i + 1) ** 1.05)
  const sum = weights.reduce((a, b) => a + b, 0)
  const split = (total) => weights.map((w) => Math.round((w / sum) * total))
  const nOpenIssues = split(openIssues)
  const nClosedIssues = split(closedIssues)
  const nOpenPrs = split(openPrs)
  const nMergedPrs = split(mergedPrs)
  const order = names.map((_, i) => i).sort(() => rng() - 0.5)
  const privateSet = new Set(order.slice(0, privateRepos).map((i) => names[i]))
  const archivedSet = new Set(order.slice(privateRepos, privateRepos + archivedRepos).map((i) => names[i]))

  const repos = names.map((name, i) => {
    const prs = []
    const mkPr = (n, state) => ({
      number: n, state, headRefName: `fix-${n}`, updatedAt: new Date(Date.UTC(2026, 10, 1) - (n % 400) * 3600e3 * 6).toISOString(),
    })
    let n = 1
    const issues = []
    for (let k = 0; k < nOpenIssues[i] + nClosedIssues[i]; k += 1) issues.push({ number: n++, state: k < nOpenIssues[i] ? 'OPEN' : 'CLOSED' })
    for (let k = 0; k < nOpenPrs[i]; k += 1) prs.push(mkPr(n++, 'OPEN'))
    for (let k = 0; k < nMergedPrs[i]; k += 1) prs.push(mkPr(n++, 'MERGED'))
    const stamp = (x, j) => ({ ...x, updatedAt: new Date(Date.UTC(2026, 10, 25) - j * 3600e3 * 3).toISOString() })
    const sortedIssues = issues.map(stamp)
    const sortedPrs = prs.map(stamp)
    return { name, private: privateSet.has(name), archived: archivedSet.has(name), issues: sortedIssues, prs: sortedPrs }
  })
  const byName = new Map(repos.map((r) => [r.name, r]))
  const openPrNumbers = (repo) => repo.prs.filter((p) => p.state === 'OPEN').map((p) => p.number)
  return { repos, byName, privateSet, archivedSet, openPrNumbers, names }
}

/** צומת issue מלא-למדי (כמו ISSUE_NODE_FIELDS); חלק מה-issues פתוחים מקושרים ל-PR פתוח של אותו מאגר */
function issueNode(org, repo, it) {
  const open = it.state === 'OPEN'
  const prs = org.openPrNumbers(repo)
  const linked = open && prs.length && it.number % 4 === 0 ? [prs[it.number % prs.length]] : []
  return {
    id: `I_${repo.name}_${it.number}`, number: it.number, title: `בעיה ${it.number} ב-${repo.name}`,
    url: `https://github.com/Otzaria/${repo.name}/issues/${it.number}`, state: it.state, stateReason: open ? null : 'COMPLETED',
    createdAt: '2026-06-01T08:00:00Z', updatedAt: it.updatedAt, closedAt: open ? null : it.updatedAt,
    author: { login: `user${it.number % 37}`, __typename: 'User' }, repository: { name: repo.name },
    labels: { nodes: [{ name: it.number % 3 ? 'bug' : 'enhancement' }, ...(it.number % 11 === 0 ? [{ name: 'good first issue' }] : [])] },
    assignees: { nodes: it.number % 5 === 0 ? [{ login: `dev${it.number % 9}` }] : [] },
    milestone: it.number % 7 === 0 ? { title: `v1.${it.number % 12}.0`, dueOn: '2027-01-01T00:00:00Z', number: 3 } : null,
    comments: { totalCount: it.number % 6 }, issueType: it.number % 2 ? { name: 'Bug' } : null,
    projectItems: { nodes: [] }, issueFieldValues: { nodes: it.number % 4 === 1 ? [{ name: 'P2', field: { id: 'F1', name: 'Priority' } }] : [] },
    subIssuesSummary: { total: 0, completed: 0 }, parent: null, blockedBy: { nodes: [] },
    closedByPullRequestsReferences: { nodes: linked.map((num) => ({ id: `PR_${repo.name}_${num}`, number: num, state: 'OPEN', isDraft: false, merged: false, repository: { name: repo.name } })) },
  }
}

function prNode(repo, it) {
  const open = it.state === 'OPEN'
  const merged = it.state === 'MERGED'
  return {
    id: `PR_${repo.name}_${it.number}`, number: it.number, title: `תיקון ${it.number}`, url: `https://github.com/Otzaria/${repo.name}/pull/${it.number}`,
    state: it.state, merged, isDraft: false, createdAt: '2026-06-01T08:00:00Z', updatedAt: it.updatedAt, closedAt: open ? null : it.updatedAt,
    mergedAt: merged ? it.updatedAt : null, isCrossRepository: false, author: { login: `dev${it.number % 9}`, __typename: 'User' },
    baseRefName: 'dev', headRefName: it.headRefName, repository: { name: repo.name, isPrivate: repo.private },
    mergeable: 'MERGEABLE', reviewDecision: it.number % 3 === 0 ? 'APPROVED' : null,
    reviewRequests: { nodes: [] }, labels: { nodes: [{ name: 'bug' }] },
    closingIssuesReferences: { nodes: [{ number: Math.max(1, it.number - 1), repository: { name: repo.name, owner: { login: 'Otzaria' } } }] },
    latestReviews: { nodes: [] },
    commits: { nodes: [{ commit: { committedDate: it.updatedAt, statusCheckRollup: { state: 'SUCCESS', contexts: { pageInfo: { hasNextPage: false }, nodes: [{ __typename: 'CheckRun', name: 'build', conclusion: 'SUCCESS', status: 'COMPLETED' }] } } } }] },
    assignees: { nodes: [] }, milestone: null, comments: { totalCount: 1 },
  }
}

const NODES_PER_ISSUE = 8
const NODES_PER_PR = 10

/** נתוני חיבור (connection) אחד לפי cursor ו-states: {totalCount, pageInfo, nodes} */
function connectionPage(org, repo, kind, states, cursor, first = 100) {
  const list = (kind === 'issues' ? repo.issues : repo.prs).filter((x) => states.includes(x.state))
  const start = cursor ? Number(String(cursor).replace(/^c/, '')) : 0
  const slice = list.slice(start, start + first)
  const end = start + slice.length
  return {
    totalCount: list.length,
    pageInfo: { hasNextPage: end < list.length, endCursor: `c${end}` },
    nodes: slice.map((x) => (kind === 'issues' ? issueNode(org, repo, x) : prNode(repo, x))),
  }
}

/**
 * @param {ReturnType<typeof buildMockOrg>} org
 * @param {{ baseMs?: number, perNodeMs?: number, jitter?: number, restMs?: number, seed?: number, permissions?: Record<string,string>,
 *   failRepos?: string[], onCall?: (info:{kind:string, ms:number, repos?:number}) => void }} [opts]
 * @returns {{ fetchImpl: Function, stats: { calls: number, graphql: number, rest: number, maxInflight: number, nodes: number } }}
 */
export function createMockGithubFetch(org, { baseMs = 120, perNodeMs = 0.4, jitter = 0.35, restMs = 90, seed = 1, permissions = {}, failRepos = [], users = {}, onCall } = {}) {
  const rng = createRng(seed)
  const stats = { calls: 0, graphql: 0, rest: 0, maxInflight: 0, nodes: 0 }
  let inflight = 0
  const jittered = (ms) => ms * (1 - jitter + rng() * jitter * 2)
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '4900' } })

  async function handle(url, init) {
    const u = new URL(url)
    if (u.pathname === '/graphql') {
      const { query, variables = {} } = JSON.parse(init.body)
      const re = /(?:(\w+):)?repository\(owner:\$(\w+),name:\$(\w+)\)/g
      const heads = [...query.matchAll(re)]
      const data = {}
      let nodes = 0
      heads.forEach((m, i) => {
        const body = query.slice(m.index, heads[i + 1]?.index ?? query.length)
        const alias = m[1] || 'repository'
        const repo = org.byName.get(variables[m[3]])
        if (!repo || failRepos.includes(repo.name)) { data[alias] = null; return }
        const kind = /issues\(first/.test(body) ? 'issues' : 'prs'
        const connection = kind === 'issues' ? 'issues' : 'pullRequests'
        const after = /after:\$(\w+)/.exec(body)?.[1]
        const states = variables[/states:\$(\w+)/.exec(body)?.[1]] || []
        const firstVar = /\(first:\$(\w+)/.exec(body)?.[1]
        const page = connectionPage(org, repo, kind, states, after ? variables[after] : null, firstVar ? variables[firstVar] : 100)
        nodes += page.nodes.length * (kind === 'issues' ? NODES_PER_ISSUE : NODES_PER_PR)
        data[alias] = { [connection]: page }
        if (/defaultBranchRef/.test(body)) data[alias].defaultBranchRef = { name: 'dev' }
      })
      return { ms: baseMs + perNodeMs * nodes, nodes, res: json({ data }) }
    }
    if (u.pathname === '/orgs/Otzaria/repos') {
      const page = Number(u.searchParams.get('page') || 1)
      const per = Number(u.searchParams.get('per_page') || 30)
      const slice = org.repos.slice((page - 1) * per, page * per).map((r) => ({ name: r.name, private: r.private, archived: r.archived }))
      return { ms: restMs, res: json(slice) }
    }
    const perm = /^\/repos\/Otzaria\/([^/]+)\/collaborators\/([^/]+)\/permission$/.exec(u.pathname)
    if (perm) {
      const level = permissions[`${perm[1]}:${perm[2]}`] ?? permissions[perm[2]] ?? 'read'
      return { ms: restMs * 0.8, res: level === 'none' ? json({ message: 'Not Found' }, 404) : json({ permission: level }) }
    }
    const user = /^\/user\/(\d+)$/.exec(u.pathname)
    if (user) {
      const login = users[user[1]]
      return { ms: restMs * 0.8, res: login ? json({ id: Number(user[1]), login }) : json({ message: 'Not Found' }, 404) }
    }
    return { ms: restMs, res: json({ message: 'Not Found' }, 404) }
  }

  const fetchImpl = async (url, init = {}) => {
    stats.calls += 1
    inflight += 1
    stats.maxInflight = Math.max(stats.maxInflight, inflight)
    try {
      const isGql = String(url).endsWith('/graphql')
      const { ms, res, nodes = 0 } = await handle(String(url), init)
      if (isGql) { stats.graphql += 1; stats.nodes += nodes } else stats.rest += 1
      onCall?.({ kind: isGql ? 'graphql' : 'rest', ms })
      await sleep(jittered(ms))
      return res
    } finally {
      inflight -= 1
    }
  }
  return { fetchImpl, stats }
}

export function loadCatalogRepos(path) {
  return JSON.parse(readFileSync(path, 'utf8')).repos
}
