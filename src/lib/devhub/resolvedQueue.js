/**
 * תור "אולי כבר נפתר": issues פתוחים שיש להם PR מקושר — האם ה-PR שסוגר אותם מוזג, והאם המיזוג כבר
 * בגרסה האחרונה שפורסמה. קריאה בלבד מ-GitHub; ההחלטה (לסגור / לבקש אימות) ידנית ב-GitHub.
 *
 * הסיווג מועבר מסקר הארגון (scripts/lib-evidence.mjs + 36-resolved-evidence.mjs), עם הבדיקות שלו.
 */
import { visibleQueueReference } from './queueReferences.js'
import { visibleOrgRepos } from './visibility.js'
import { createLimiter } from './concurrency.js'

const BOTS = /\[bot\]$|^(otzaria-bot|github-actions|renovate|OtzariaBot)$/i
const MEMBER = new Set(['MEMBER', 'OWNER', 'COLLABORATOR'])
const BATCH = 25
const MAX_COMPARES = 40
const COMPARE_CONCURRENCY = 6
const GRAPHQL_CONCURRENCY = 3

/**
 * ראיות ל-issue אחד מה-PR המקושרים אליו (lib-evidence.mjs, classifyEvidence).
 * PR שסוגרים את ה-issue (מילת סגירה / קישור Development) קובעים; PR שרק מזכיר משמש רק כשאין PR סוגר,
 * והתוצאה מסומנת כחלשה (basis 'mention-only').
 * @param {{ state:string, merged:boolean, closesIssue:boolean, inLatestRelease:'yes'|'no'|'unknown'|null }[]} prs
 */
export function classifyEvidence(prs, outsiderCommentsAfterMerge = 0) {
  if (!prs.length) return { status: 'no-merged-pr', basis: 'none' }
  const closing = prs.filter((p) => p.closesIssue)
  const basis = closing.length ? 'closing-pr' : 'mention-only'
  const relevant = closing.length ? closing : prs
  const merged = relevant.filter((p) => p.merged)
  let status
  if (!merged.length) status = relevant.some((p) => p.state === 'OPEN') ? 'pr-open' : 'no-merged-pr'
  else if (outsiderCommentsAfterMerge) status = 'merged-but-outsider-commented-after'
  else if (relevant.some((p) => p.state === 'OPEN')) status = 'pr-open'
  else if (merged.every((p) => p.inLatestRelease === 'yes')) status = 'released'
  else if (merged.some((p) => p.inLatestRelease === 'no')) status = 'merged-not-released'
  else status = 'merged-release-unknown'
  return { status, basis }
}

export const EVIDENCE_STATUS = Object.freeze({
  released: { label: 'מוזג ושוחרר', tone: 'success', suggestion: 'לבקש מהמדווח לאמת בגרסה האחרונה, ואז לסגור' },
  'merged-not-released': { label: 'מוזג, טרם שוחרר', tone: 'info', suggestion: 'לא לסגור עד שהגרסה תצא' },
  'merged-release-unknown': { label: 'מוזג, לא ידוע אם שוחרר', tone: 'neutral', suggestion: 'לבדוק ידנית אם המיזוג בגרסה האחרונה' },
  'merged-but-outsider-commented-after': { label: 'מוזג, אבל דווח שוב אחרי המיזוג', tone: 'warning', suggestion: 'לקרוא את התגובות אחרי המיזוג: ייתכן שהבעיה חזרה' },
  'pr-open': { label: 'PR פתוח', tone: 'neutral', suggestion: 'לא נפתר: PR פתוח' },
  'no-merged-pr': { label: 'אין PR ממוזג', tone: 'neutral', suggestion: 'אין PR ממוזג: לבדוק בקוד או לבקש מידע' },
})

export const BASIS_LABELS = Object.freeze({ 'closing-pr': 'לפי PR סוגר', 'mention-only': 'לפי אזכור בלבד (ראיה חלשה)', none: 'אין PR' })

const PR = 'number state merged mergedAt url repository{name owner{login}} mergeCommit{oid}'
const ISSUE_FIELDS = `number title url createdAt updatedAt
 closedByPullRequestsReferences(first:10,includeClosedPrs:true){pageInfo{hasNextPage} nodes{${PR}}}
 timelineItems(last:50,itemTypes:[CROSS_REFERENCED_EVENT]){pageInfo{hasPreviousPage} nodes{... on CrossReferencedEvent{willCloseTarget source{... on PullRequest{${PR}}}}}}
 comments(last:30){pageInfo{hasPreviousPage} nodes{author{login} authorAssociation createdAt}}`

/** הגרסה האחרונה שפורסמה (לא טיוטה ולא pre-release), או null */
export async function latestRelease(github, org, repo) {
  const list = await github.rest(`/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/releases?per_page=20`)
  const rel = (Array.isArray(list) ? list : []).find((r) => !r.draft && !r.prerelease)
  return rel ? { tag: rel.tag_name, url: rel.html_url, publishedAt: rel.published_at } : null
}

/** האם הקומיט בתוך התגית: compare tag...oid — behind/identical = כן, ahead/diverged = לא */
async function inRelease(github, org, repo, tag, oid) {
  if (!oid || !tag) return null
  try {
    const d = await github.rest(`/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/compare/${encodeURIComponent(tag)}...${encodeURIComponent(oid)}`)
    return d?.status === 'behind' || d?.status === 'identical' ? 'yes' : d?.status === 'ahead' || d?.status === 'diverged' ? 'no' : 'unknown'
  } catch {
    return 'unknown'
  }
}

/** issue מ-GraphQL → שורת תצוגה עם הראיות (inReleaseOf — פונקציה אסינכרונית לקומיט) */
export async function evidenceRow(issue, { repo, inReleaseOf }) {
  const prs = new Map()
  for (const p of issue.closedByPullRequestsReferences?.nodes || []) prs.set(`${p.repository.name}#${p.number}`, { ...p, closes: true })
  for (const t of issue.timelineItems?.nodes || []) {
    const p = t.source
    if (!p?.number || !p.repository) continue
    const key = `${p.repository.name}#${p.number}`
    if (!prs.has(key)) prs.set(key, { ...p, closes: Boolean(t.willCloseTarget) })
  }
  const list = []
  for (const [key, p] of prs) {
    list.push({
      key, repo: p.repository.name, number: p.number, url: p.url, state: p.state, merged: Boolean(p.merged), mergedAt: p.mergedAt || null,
      closesIssue: p.closes, inLatestRelease: p.merged && p.repository.name === repo ? await inReleaseOf(p.mergeCommit?.oid) : null,
    })
  }
  const closing = list.filter((p) => p.closesIssue)
  const lastMerge = (closing.length ? closing : list).filter((p) => p.merged).map((p) => p.mergedAt).sort().pop() || null
  const after = lastMerge ? (issue.comments?.nodes || []).filter((c) => c.createdAt > lastMerge && !BOTS.test(c.author?.login || '')) : []
  // תגובה של מי שמחוץ לארגון אחרי המיזוג עשויה להיות שחזור חדש; תגובות חברים הן לרוב עדכוני מצב
  const outsider = after.filter((c) => !MEMBER.has(c.authorAssociation)).length
  let { status, basis } = classifyEvidence(list, outsider)
  // Connections are bounded. Missing links/comments must never become proof that a fix shipped.
  const evidenceIncomplete = Boolean(issue.hiddenReferences
    || issue.closedByPullRequestsReferences?.pageInfo?.hasNextPage
    || issue.timelineItems?.pageInfo?.hasPreviousPage
    || (issue.comments?.pageInfo?.hasPreviousPage && lastMerge
      && (!issue.comments.nodes?.length || issue.comments.nodes[0].createdAt > lastMerge)))
  if (evidenceIncomplete && status === 'released') status = 'merged-release-unknown'
  return {
    repo, number: issue.number, title: issue.title, url: issue.url, createdAt: issue.createdAt, updatedAt: issue.updatedAt,
    status, basis, evidenceIncomplete, outsiderCommentsAfterMerge: outsider, memberCommentsAfterMerge: after.length - outsider, prs: list,
    suggestion: EVIDENCE_STATUS[status]?.suggestion || 'לבדוק ידנית',
  }
}

/**
 * התור כולו: חיפוש issues פתוחים עם PR מקושר (linked:pr), ראיות לכל אחד, ובדיקה מול הגרסה האחרונה.
 * עד MAX_COMPARES השוואות לטעינה; מעבר לכך — "לא נבדק" (unknown), כדי לא להעמיס על מגבלת הקצב.
 * @param {{ github, org: string, repo: string, searchIssues: Function }} deps  searchIssues מ-githubQueries
 */
export async function fetchResolvedQueue({
  github, access, org, repo, searchIssues, selectedCandidates = null,
  compareBudget = { remaining: MAX_COMPARES, limit: createLimiter(COMPARE_CONCURRENCY) },
}) {
  const [{ rows: candidates, truncated }, release] = await Promise.all([
    selectedCandidates ? Promise.resolve({ rows: selectedCandidates, truncated: false }) : searchIssues(github, `repo:${org}/${repo} is:issue is:open linked:pr`, { maxPages: 2 }),
    latestRelease(github, org, repo),
  ])

  // 1. ה-batches של GraphQL במקביל (מוגבל), והסדר נשמר
  const numbers = candidates.map((c) => c.number)
  const chunks = []
  for (let i = 0; i < numbers.length; i += BATCH) chunks.push(numbers.slice(i, i + BATCH))
  const batches = await mapLimit(chunks, GRAPHQL_CONCURRENCY, async (chunk) => {
    const query = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){${chunk.map((n) => `i${n}:issue(number:${n}){${ISSUE_FIELDS}}`).join(' ')}}}`
    const data = await github.graphql(query, { owner: org, name: repo })
    return chunk.map((n) => data?.repository?.[`i${n}`]).filter(Boolean)
  })
  // Authorization stays after the shared raw-data cache and before any release comparisons.
  const issues = await Promise.all(batches.flat().map(async (issue) => {
    const closed = issue.closedByPullRequestsReferences?.nodes || []
    const timeline = issue.timelineItems?.nodes || []
    const visibleClosed = await Promise.all(closed.map((p) => visibleQueueReference(p, { access, org })))
    const visibleTimeline = await Promise.all(timeline.map((t) => visibleQueueReference(t.source, { access, org })))
    return {
      ...issue,
      hiddenReferences: visibleClosed.some((v) => !v) || visibleTimeline.some((v, j) => !v && timeline[j].source?.number),
      closedByPullRequestsReferences: { ...issue.closedByPullRequestsReferences, nodes: closed.filter((_, j) => visibleClosed[j]) },
      timelineItems: { ...issue.timelineItems, nodes: timeline.filter((_, j) => visibleTimeline[j]) },
    }
  }))

  // 2. ההשוואות לגרסה: אותם קומיטים ובאותו סדר כמו קודם (עד MAX_COMPARES), במקביל ומוגבל
  const oids = []
  if (release) {
    const seen = new Set()
    for (const issue of issues) {
      for (const p of issueMergedPrs(issue)) {
        const oid = p.mergeCommit?.oid
        if (!oid || p.repository?.name !== repo || seen.has(oid)) continue
        seen.add(oid)
        oids.push(oid)
      }
    }
  }
  const checked = oids.slice(0, compareBudget.remaining)
  compareBudget.remaining -= checked.length
  const results = await Promise.all(checked.map((oid) => compareBudget.limit(() => inRelease(github, org, repo, release.tag, oid))))
  const inReleaseByOid = new Map(checked.map((oid, i) => [oid, results[i]]))
  const inReleaseOf = async (oid) => (!release || !oid ? null : inReleaseByOid.get(oid) ?? 'unknown')

  const rows = []
  for (const issue of issues) rows.push(await evidenceRow(issue, { repo, inReleaseOf }))
  return { rows, release, truncated, comparesCapped: checked.length < oids.length }
}

/** ה-PR הממוזגים של issue, בסדר שבו evidenceRow עובר עליהם (סוגרים ואחריהם אזכורים, בלי כפילות) */
function issueMergedPrs(issue) {
  const prs = new Map()
  for (const p of issue.closedByPullRequestsReferences?.nodes || []) prs.set(`${p.repository?.name}#${p.number}`, p)
  for (const t of issue.timelineItems?.nodes || []) {
    const p = t.source
    if (!p?.number || !p.repository) continue
    const key = `${p.repository.name}#${p.number}`
    if (!prs.has(key)) prs.set(key, p)
  }
  return [...prs.values()].filter((p) => p.merged)
}

/** map עם הגבלת מקביליות; התוצאות בסדר הקלט */
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

/** Discover candidates across the organization once, then verify release evidence
 * only in visible, non-archived repositories that actually have candidates. */
export async function fetchOrganizationResolvedQueue({ github, access, org, searchIssues }) {
  const visible = new Map((await visibleOrgRepos({ github, access, org })).map((r) => [r.name.toLowerCase(), r.name]))
  const { rows, truncated } = await searchIssues(github, `org:${org} is:issue is:open archived:false linked:pr`, { maxPages: 10 })
  const groups = new Map()
  for (const row of rows) {
    const repo = visible.get(String(row.repo).toLowerCase())
    if (!repo) continue
    if (!groups.has(repo)) groups.set(repo, [])
    groups.get(repo).push(row)
  }
  const limit = createLimiter(3)
  const compareBudget = { remaining: MAX_COMPARES, limit: createLimiter(COMPARE_CONCURRENCY) }
  const repos = [...groups.keys()]
  const results = await Promise.allSettled(repos.map((repo) => limit(() => fetchResolvedQueue({
    github, access, org, repo, searchIssues, selectedCandidates: groups.get(repo), compareBudget,
  }))))
  const out = { rows: [], releases: {}, truncated, comparesCapped: false, failedRepos: [] }
  results.forEach((result, i) => {
    const repo = repos[i]
    if (result.status === 'rejected') { out.failedRepos.push(repo); return }
    out.rows.push(...result.value.rows)
    out.releases[repo] = result.value.release
    out.comparesCapped ||= result.value.comparesCapped
  })
  return out
}
