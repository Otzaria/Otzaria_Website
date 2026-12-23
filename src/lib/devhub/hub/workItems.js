/**
 * המרת צמתי GraphQL של issue ו-PR לשורת WorkItem אחידה (ראו phase6/WORKITEM-CONTRACT.md). טהור: אין כאן רשת.
 *
 * - הקלט כבר מכיל רק מאגרים שהצופה רשאי לראות; בנוסף, *כל הפניה בין פריטים* (תלות, אב, PR מקושר, issue שנסגר ע"י PR)
 *   נחתכת למאגרים שבמתארים (ctx.descriptors = מה שהצופה רואה), וגם דגל "חסום" נקבע רק מחוסמים גלויים — כך שאף ערך
 *   לא מרמז על מאגר שהצופה לא רואה.
 * - הסיווג של PR (CI, ממתין ל-, מוכן למיזוג) הוא prWaiting.classify הקיים; לא נבנית לוגיקה מקבילה.
 * - מה שנגזר בהיוריסטיקה (ממתין ל-, מקור) נושא ראיה (sourceBasis) או מתועד כאן, ואינו מוצג כעובדה רשמית.
 */
import { issueMetaFromNode } from '../issueMeta.js'
import { classify, PR_FIELDS } from '../prWaiting.js'
import { AREA_FIELD, STATUS_FIELD } from '../projectFields.js'
import { deriveItemVersion } from './versions.js'

export const ISSUE_NODE_FIELDS = `id number title url state stateReason createdAt updatedAt closedAt
 author{login __typename} repository{name owner{login}}
 labels(first:30){nodes{name}} assignees(first:10){nodes{login}}
 milestone{title dueOn number} comments{totalCount} issueType{name}
 projectItems(first:10){nodes{id project{id number owner{... on Organization{login}}}
  status:fieldValueByName(name:"${STATUS_FIELD}"){... on ProjectV2ItemFieldSingleSelectValue{name optionId}}
  area:fieldValueByName(name:"${AREA_FIELD}"){... on ProjectV2ItemFieldSingleSelectValue{name optionId}}}}
 issueFieldValues(first:10){nodes{... on IssueFieldSingleSelectValue{name optionId field{... on IssueFieldSingleSelect{id name}}}}}
 subIssuesSummary{total completed} subIssues(first:20){nodes{state repository{name owner{login}}}} parent{number repository{name owner{login}}}
 blockedBy(first:10){nodes{number state repository{name owner{login}}}}
 closedByPullRequestsReferences(first:5,includeClosedPrs:true){nodes{id number state isDraft merged repository{name owner{login}}}}`

export const PR_NODE_FIELDS = `${PR_FIELDS} id state merged closedAt mergedAt isCrossRepository
 assignees(first:10){nodes{login}} milestone{title dueOn number} comments{totalCount}`

const EFFORT_FIELD = 'Effort'
const DAY_MS = 864e5
const BLOCKED_LABEL = /^(blocked|חסום)/i
const AGENT_LOGIN = /^(copilot|copilot-swe-agent|claude|codex|devin-ai-integration|cursor|jules)(\[bot\])?$/i
const AGENT_BRANCH = /^(codex|claude|copilot|cursor|devin|jules|aider)[/-]/i
const AUTOMATION_LOGIN = /\[bot\]$|^(otzaria-bot|OtzariaBot|github-actions|renovate|dependabot)$/i
const AUTOMATION_BRANCH = /^(renovate|dependabot|auto|bot|sync|update-|gh-readonly)[/-]/i

const lower = (s) => String(s || '').toLowerCase()
const names = (conn) => (conn?.nodes || []).map((n) => n?.name).filter(Boolean)

/**
 * מקור הפריט: אדם / אוטומציה / סוכן / לא ידוע, עם הראיה לסיווג. "אדם" הוא ברירת המחדל כשאין ראיה אחרת
 * (basis: 'none'); סוכן לפי ענף הוא רמז (PR שנפתח בידי אדם מענף של סוכן ייספר כסוכן) ולכן הראיה מוצגת.
 * @returns {{ source: 'human'|'automation'|'agent'|'unknown', basis: 'author-type'|'login'|'branch'|'none' }}
 */
export function computeSource({ login = null, type = null, branch = null } = {}) {
  if (!login) return { source: 'unknown', basis: 'none' }
  if (AGENT_LOGIN.test(login)) return { source: 'agent', basis: 'login' }
  if (type === 'Bot') return { source: 'automation', basis: 'author-type' }
  if (AUTOMATION_LOGIN.test(login)) return { source: 'automation', basis: 'login' }
  if (branch && AGENT_BRANCH.test(branch)) return { source: 'agent', basis: 'branch' }
  if (branch && AUTOMATION_BRANCH.test(branch)) return { source: 'automation', basis: 'branch' }
  return { source: 'human', basis: 'none' }
}

function repoContext({ descriptors = [], org = null }) {
  const byName = new Map(descriptors.map((d) => [lower(d.repo), d]))
  return {
    byName,
    sees: (repo) => byName.has(lower(repo)),
    ownerOk: (owner) => !org || lower(owner) === lower(org),
  }
}

/**
 * סיכום משימות המשנה בלי לספור מאגר שהצופה לא רואה: כשיש פריט מוסתר סופרים רק את הגלויים; כשאין — הסיכום של GitHub,
 * שמדויק גם ל-issue עם יותר משימות מאלה שנטענו.
 */
function visibleSubIssues(node, visibleRef) {
  const total = node.subIssuesSummary?.total ?? 0
  if (!total) return null
  const nodes = (node.subIssues?.nodes || []).filter(Boolean)
  const seen = nodes.filter((n) => visibleRef(n.repository))
  if (seen.length === nodes.length) return { total, completed: node.subIssuesSummary?.completed ?? 0 }
  return seen.length ? { total: seen.length, completed: seen.filter((n) => lower(n.state) === 'closed').length } : null
}

/** "הבא בתור": על מי מחכה issue — היוריסטיקה מתועדת, לא עובדה רשמית */
export function deriveIssueWaitingOn(issue) {
  if (issue.state === 'closed') return 'none'
  if (issue.status === 'ממתין לסיווג') return 'triage'
  if (issue.status === 'ממתין למידע') return 'info'
  if (issue.status === 'מוזג – טרם שוחרר') return 'release'
  const open = (issue.linkedPrs || []).filter((p) => p.state === 'open' && !p.merged)
  if (open.length) {
    if (open.some((p) => p.draft || p.ci === 'failing')) return 'author'
    if (open.some((p) => p.ci === 'pending')) return 'ci'
    return 'reviewer'
  }
  if (issue.status === 'בסקירה') return 'reviewer'
  return issue.assignees?.length ? 'none' : 'maintainer'
}

function commonFields(node, d, repo, names_) {
  return {
    repo,
    repoHe: d?.heName || names_?.[repo] || repo,
    repoActive: d ? d.active : true,
    repoFork: d ? d.fork : false,
    repoArchived: d ? d.archived : false,
    maintainers: (d?.maintainers || []).map((login) => ({ login, inferred: true })),
    number: node.number,
    title: node.title,
    url: node.url,
    labels: names(node.labels),
    labelKinds: {},
    assignees: (node.assignees?.nodes || []).map((a) => a?.login).filter(Boolean),
    milestone: node.milestone ? { title: node.milestone.title, dueOn: node.milestone.dueOn ?? null, number: node.milestone.number ?? null } : null,
    createdAt: node.createdAt,
    updatedAt: node.updatedAt,
    commentsCount: node.comments?.totalCount ?? 0,
    reportLink: null,
    claim: null,
  }
}

/**
 * @param {object} node  צורת ISSUE_NODE_FIELDS
 * @param {{ descriptors?: object[], org?: string|null, now?: number, names?: Record<string,string>, orgVersionOf?: (x: {repo:string, milestone:object|null}) => string|null }} ctx
 */
export function issueNodeToWorkItem(node, ctx = {}) {
  const rc = repoContext(ctx)
  const repo = node.repository?.name
  const d = rc.byName.get(lower(repo))
  const meta = issueMetaFromNode(node)
  const effort = (node.issueFieldValues?.nodes || []).find((v) => v?.field?.name === EFFORT_FIELD)?.name ?? null
  const visibleRef = (r) => r?.name && rc.ownerOk(r.owner?.login) && rc.sees(r.name)
  const blockers = (node.blockedBy?.nodes || []).filter((b) => b && visibleRef(b.repository))
  const parentOk = node.parent && visibleRef(node.parent.repository)
  const labels = names(node.labels)
  const author = node.author?.login || null
  const src = computeSource({ login: author, type: node.author?.__typename })
  const item = {
    ...commonFields(node, d, repo, ctx.names),
    kind: 'issue',
    key: `${repo}#${node.number}`,
    nodeId: node.id,
    state: lower(node.state) === 'open' ? 'open' : 'closed',
    stateReason: node.stateReason ? lower(node.stateReason) : null,
    author,
    source: src.source,
    sourceBasis: src.basis,
    issueType: node.issueType?.name ?? null,
    priority: meta.priority,
    effort,
    area: meta.area || d?.area || null,
    areaSource: meta.area ? 'project' : d?.area ? 'repo' : null,
    status: meta.status,
    version: deriveItemVersion(node.milestone, ctx.orgVersionOf?.({ repo, milestone: node.milestone }) ?? null),
    closedAt: node.closedAt ?? null,
    blockedBy: blockers.map((b) => `${b.repository.name}#${b.number}`),
    blocked: labels.some((l) => BLOCKED_LABEL.test(l)) || blockers.some((b) => lower(b.state) === 'open'),
    parent: parentOk ? `${node.parent.repository.name}#${node.parent.number}` : null,
    subIssues: visibleSubIssues(node, visibleRef),
    linkedPrs: (node.closedByPullRequestsReferences?.nodes || [])
      .filter((p) => p && visibleRef(p.repository))
      .map((p) => ({ key: `${p.repository.name}#${p.number}`, state: lower(p.state) === 'open' ? 'open' : 'closed', merged: Boolean(p.merged), draft: Boolean(p.isDraft), ci: 'unknown' })),
    closingIssues: [],
  }
  return { ...item, waitingOn: deriveIssueWaitingOn(item) }
}

function prWaitingOn(c, node) {
  if (c.waitingOn === 'author') return 'author'
  if (c.waitingOn === 'ci') return 'ci'
  if (c.waitingOn === 'ready-to-merge') return 'maintainer'
  return node.reviewRequests?.nodes?.length ? 'reviewer' : 'maintainer'
}

/**
 * צמתי PR → WorkItem. מקבל את כל הקבוצה כדי לזהות PR מוערם (ענף הבסיס שלו הוא ענף הראש של PR אחר באותו מאגר).
 * @param {object[]} nodes  צורת PR_NODE_FIELDS
 * @param {{ descriptors?: object[], org?: string|null, now?: number, names?: Record<string,string> }} ctx
 */
export function prNodesToWorkItems(nodes, ctx = {}) {
  const rc = repoContext(ctx)
  const now = ctx.now ?? Date.now()
  const heads = new Map()
  for (const n of nodes) {
    if (!n.isCrossRepository && n.repository?.name) heads.set(`${lower(n.repository.name)}:${n.headRefName}`, `${n.repository.name}#${n.number}`)
  }
  return nodes.map((node) => {
    const repo = node.repository?.name
    const d = rc.byName.get(lower(repo))
    const c = classify(node)
    const open = lower(node.state) === 'open'
    const merged = Boolean(node.merged) || lower(node.state) === 'merged'
    const author = node.author?.login || null
    const src = computeSource({ login: author, type: node.author?.__typename, branch: node.headRefName })
    const stackedOn = heads.get(`${lower(repo)}:${node.baseRefName}`) || null
    const readyToMerge = open && c.waitingOn === 'ready-to-merge'
    return {
      ...commonFields(node, d, repo, ctx.names),
      kind: 'pr',
      key: `${repo}#${node.number}`,
      nodeId: node.id,
      state: open ? 'open' : 'closed',
      stateReason: null,
      author,
      source: src.source,
      sourceBasis: src.basis,
      issueType: null,
      priority: null,
      effort: null,
      area: d?.area || null,
      areaSource: d?.area ? 'repo' : null,
      status: null,
      version: deriveItemVersion(node.milestone, ctx.orgVersionOf?.({ repo, milestone: node.milestone }) ?? null),
      closedAt: node.mergedAt || node.closedAt || null,
      waitingOn: open ? prWaitingOn(c, node) : 'none',
      waitingReasons: open ? c.reasons : [],
      blocked: false,
      blockedBy: [],
      parent: null,
      subIssues: null,
      linkedPrs: [],
      closingIssues: (node.closingIssuesReferences?.nodes || [])
        .filter((r) => r?.repository?.name && rc.ownerOk(r.repository.owner?.login) && rc.sees(r.repository.name))
        .map((r) => `${r.repository.name}#${r.number}`),
      draft: Boolean(node.isDraft),
      merged,
      ci: c.ci,
      ciDidNotRun: c.ciDidNotRun,
      reviewDecision: node.reviewDecision ?? null,
      reviewers: (node.latestReviews?.nodes || []).map((r) => r?.author?.login).filter((l) => l && l !== author),
      requestedReviewers: (node.reviewRequests?.nodes || []).map((r) => r?.requestedReviewer?.login || r?.requestedReviewer?.name).filter(Boolean),
      mergeable: node.mergeable ?? null,
      baseRef: node.baseRefName,
      headRef: node.headRefName,
      stackedOn: stackedOn && stackedOn !== `${repo}#${node.number}` ? stackedOn : null,
      readyToMerge,
      idleDays: node.updatedAt ? Math.max(0, Math.round((now - Date.parse(node.updatedAt)) / DAY_MS)) : null,
    }
  })
}

/**
 * מצב ה-CI של PR מקושר לכל issue, מתוך ה-PR שנטענו (אחרת "לא ידוע"), וחישוב מחדש של "ממתין ל-". לא משנה את הקלט.
 * @param {object[]} issues  WorkItem של issue
 * @param {object[]} prs  WorkItem של PR
 */
export function attachLinkedPrState(issues, prs) {
  const byKey = new Map(prs.map((p) => [p.key, p]))
  return issues.map((issue) => {
    if (!issue.linkedPrs.length) return issue
    const linkedPrs = issue.linkedPrs.map((l) => {
      const pr = byKey.get(l.key)
      return pr ? { ...l, ci: pr.ci, draft: pr.draft } : l
    })
    const next = { ...issue, linkedPrs }
    return { ...next, waitingOn: deriveIssueWaitingOn(next) }
  })
}
