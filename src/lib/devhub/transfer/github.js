/**
 * מתאם GitHub לכלי ההעברה, השכפול והפיצול. fetch מוזרק: בבדיקות אין רשת ואין שום כתיבה אמיתית.
 *
 * קריאה — טוקן הקריאה (GITHUB_DEVHUB_TOKEN) דרך השכבה הקיימת (createDevhubGithub: מגבלת קצב, בלי מטמון כאן).
 * כתיבה — רק טוקן הכתיבה (GITHUB_DEVHUB_ACTIONS_TOKEN); בלעדיו כל כתיבה נכשלת לפני הרשת (kind:'auth'), ולעולם לא נופלת לטוקן הקריאה.
 * מבני ה-REST של Sub-issues ושל תלויות ("blocked by") נבנו לפי התיעוד ולא נבדקו מול GitHub אמיתי: הפיילוט מאמת אותם.
 */
import { createDevhubGithub, createTtlCache, DevhubGithubError } from '../github.js'
import { AREA_FIELD, STATUS_FIELD } from '../projectFields.js'

const API = 'https://api.github.com'
const TIMEOUT_MS = 20_000
const REPO_RE = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/
const lc = (s) => String(s ?? '').toLowerCase()

const ISSUE_QUERY = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){visibility isArchived
 issue(number:$number){id databaseId number title body url state stateReason comments{totalCount}
  labels(first:100){nodes{name}} assignees(first:20){nodes{login}} milestone{title} issueType{name}
  projectItems(first:20){nodes{project{number} status:fieldValueByName(name:"${STATUS_FIELD}"){... on ProjectV2ItemFieldSingleSelectValue{name}} area:fieldValueByName(name:"${AREA_FIELD}"){... on ProjectV2ItemFieldSingleSelectValue{name}}}}
  timelineItems(first:40,itemTypes:[CROSS_REFERENCED_EVENT,CONNECTED_EVENT]){nodes{__typename
   ... on CrossReferencedEvent{source{... on PullRequest{number state repository{name owner{login}}}}}
   ... on ConnectedEvent{subject{... on PullRequest{number state repository{name owner{login}}}}}}}}}}`

const REPO_QUERY = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){id isArchived hasIssuesEnabled visibility
 labels(first:100){nodes{name}} milestones(first:50,states:OPEN){nodes{title number}} issueTypes(first:20){nodes{name}}}}`

/** צומת issue מ-ISSUE_QUERY → עובדות מנורמלות (טהור). PR מארגון אחר אינו נכלל: המפתח repo#n היה מציג אותו כמאגר שלנו */
export function issueFactsFromNode(repo, repository, issue, org = 'Otzaria') {
  if (!issue) return null
  const prs = []
  for (const t of issue.timelineItems?.nodes || []) {
    const pr = t.source?.number ? t.source : t.subject?.number ? t.subject : null
    const owner = pr?.repository?.owner?.login
    if (owner && lc(owner) !== lc(org)) continue
    if (pr && !prs.some((p) => p.key === `${pr.repository?.name}#${pr.number}`)) prs.push({ key: `${pr.repository?.name ?? repo}#${pr.number}`, state: lc(pr.state) === 'open' ? 'open' : lc(pr.state) })
  }
  return {
    repo, number: issue.number, nodeId: issue.id, databaseId: issue.databaseId ?? null, title: issue.title, body: issue.body ?? '', url: issue.url,
    state: lc(issue.state) === 'closed' ? 'closed' : 'open', stateReason: issue.stateReason ? lc(issue.stateReason) : null,
    visibility: lc(repository?.visibility) || 'public', archived: Boolean(repository?.isArchived),
    labels: (issue.labels?.nodes || []).map((l) => l.name), assignees: (issue.assignees?.nodes || []).map((a) => a.login),
    milestone: issue.milestone?.title ?? null, issueType: issue.issueType?.name ?? null, commentsCount: issue.comments?.totalCount ?? 0,
    projectItems: (issue.projectItems?.nodes || []).map((p) => ({ projectNumber: p.project?.number, status: p.status?.name ?? null, area: p.area?.name ?? null })),
    linkedPrs: prs,
  }
}

/**
 * @param {{ readToken: string, writeToken?: string|null, fetchImpl?: typeof fetch, org?: string }} opts
 */
export function createTransferGithub({ readToken, writeToken = null, fetchImpl = fetch, org = 'Otzaria' }) {
  const read = createDevhubGithub({ token: readToken, fetchImpl, cache: createTtlCache({ ttlMs: 0 }), userAgent: 'otzaria-developer-hub-transfer' })
  const repoPath = (repo) => {
    if (!REPO_RE.test(repo)) throw new DevhubGithubError('invalid repo name', 400)
    return `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}`
  }

  async function write(path, method, body) {
    if (!writeToken) throw new DevhubGithubError('GITHUB_DEVHUB_ACTIONS_TOKEN missing', 0, { kind: 'auth' })
    let res
    try {
      res = await fetchImpl(`${API}${path}`, {
        method,
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${writeToken}`, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'otzaria-developer-hub-transfer', 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch (err) {
      throw new DevhubGithubError(`GitHub write failed: ${err?.message}`, 0, { kind: 'unavailable', timeout: err?.name === 'TimeoutError' })
    }
    let data = null
    try { const text = await res.text(); data = text ? JSON.parse(text) : null } catch { if (res.ok) throw new DevhubGithubError('GitHub write returned an unreadable result; verify before retrying', 0, { kind: 'unavailable' }) }
    if (!res.ok) throw Object.assign(new DevhubGithubError(`GitHub write ${res.status}: ${data?.message || ''}`, res.status), { githubMessage: String(data?.message || '') })
    return data
  }

  async function loadRepoFacts(repo, { assigneesToCheck = [] } = {}) {
    const data = await read.graphql(REPO_QUERY, { owner: org, name: repo })
    const r = data?.repository
    if (!r) return { repo, found: false, archived: false, issuesEnabled: false, visibility: null, labels: [], assignableLogins: [], milestones: [], issueTypes: [] }
    const assignableLogins = []
    for (const login of [...new Set(assigneesToCheck)].slice(0, 20)) {
      const s = await read.restStatus(`${repoPath(repo)}/assignees/${encodeURIComponent(login)}`)
      if (s.status === 204 || s.status === 200) assignableLogins.push(login)
    }
    return {
      repo, found: true, archived: Boolean(r.isArchived), issuesEnabled: Boolean(r.hasIssuesEnabled), visibility: lc(r.visibility),
      labels: (r.labels?.nodes || []).map((l) => l.name), milestones: (r.milestones?.nodes || []).map((m) => ({ title: m.title, number: m.number })),
      issueTypes: (r.issueTypes?.nodes || []).map((t) => t.name), assignableLogins,
    }
  }

  async function loadIssueFacts(repo, number) {
    const data = await read.graphql(ISSUE_QUERY, { owner: org, name: repo, number })
    return issueFactsFromNode(repo, data?.repository, data?.repository?.issue, org)
  }

  /** ההרשאה של login במאגר (read/triage/write/maintain/admin) או null */
  async function permission(repo, login) {
    const r = await read.restStatus(`${repoPath(repo)}/collaborators/${encodeURIComponent(login)}/permission`)
    return r.status === 200 ? r.data?.role_name || r.data?.permission || null : null
  }

  /** לאן מפנה הכתובת הישנה של issue (GET עוקב אחרי 301): המיקום הנוכחי, או null כשלא נמצא */
  async function resolveIssueLocation(repo, number) {
    const r = await read.restStatus(`${repoPath(repo)}/issues/${number}`)
    if (r.status !== 200 || !r.data) return null
    const m = /\/repos\/[^/]+\/([^/]+)$/.exec(String(r.data.repository_url || ''))
    return { repo: m ? decodeURIComponent(m[1]) : repo, number: r.data.number, nodeId: r.data.node_id ?? null }
  }

  async function findIssueByMarker(repo, marker) {
    for (let page = 1; page <= 20; page += 1) {
      const list = await read.rest(`${repoPath(repo)}/issues?state=all&sort=created&direction=desc&per_page=100&page=${page}`)
      if (!Array.isArray(list)) throw new DevhubGithubError('GitHub returned an invalid issue list', 0, { kind: 'unavailable' })
      const hit = list.find((i) => !i.pull_request && String(i.body || '').includes(marker))
      if (hit) return { id: hit.id, nodeId: hit.node_id, number: hit.number, url: hit.html_url }
      if (list.length < 100) return null
    }
    // An incomplete search cannot establish that a previous write did not succeed.
    throw new DevhubGithubError('Issue recovery scan limit reached; manual verification required', 0, { kind: 'unavailable' })
  }

  async function findCommentByMarker(repo, number, marker) {
    for (let page = 1; page <= 5; page += 1) {
      const list = await read.rest(`${repoPath(repo)}/issues/${number}/comments?per_page=100&page=${page}`)
      if (!Array.isArray(list)) throw new DevhubGithubError('GitHub returned an invalid comment list', 0, { kind: 'unavailable' })
      const arr = list
      const hit = arr.find((c) => String(c.body || '').includes(marker))
      if (hit) return { id: hit.id, url: hit.html_url }
      if (arr.length < 100) return null
    }
    throw new DevhubGithubError('Comment recovery scan limit reached; manual verification required', 0, { kind: 'unavailable' })
  }

  async function createIssue(repo, { title, body, labels = [], assignees = [], milestone = null }) {
    const payload = { title, body, ...(labels.length ? { labels } : {}), ...(assignees.length ? { assignees } : {}), ...(milestone ? { milestone } : {}) }
    const d = await write(`${repoPath(repo)}/issues`, 'POST', payload)
    if (!d?.id || !d?.number) throw new DevhubGithubError('GitHub create issue returned no issue; verify before retrying', 0, { kind: 'unavailable' })
    return { id: d.id, nodeId: d.node_id ?? null, number: d.number, url: d.html_url }
  }

  async function commentOnIssue(repo, number, body) {
    const d = await write(`${repoPath(repo)}/issues/${number}/comments`, 'POST', { body })
    return { id: d?.id ?? null, url: d?.html_url ?? null }
  }

  /** "כבר מצורף" אינו כישלון: הצעד בטוח לניסיון חוזר */
  async function addSubIssue(parentRepo, parentNumber, childId) {
    try {
      await write(`${repoPath(parentRepo)}/issues/${parentNumber}/sub_issues`, 'POST', { sub_issue_id: childId })
    } catch (err) {
      if (err?.status === 422 && /already|duplicate|exists/i.test(err.githubMessage || '')) return { ok: true, alreadyAttached: true }
      throw err
    }
    return { ok: true }
  }

  async function addBlockedBy(repo, number, blockerId) {
    try {
      await write(`${repoPath(repo)}/issues/${number}/dependencies/blocked_by`, 'POST', { issue_id: blockerId })
    } catch (err) {
      if (err?.status === 422 && /already|duplicate|exists/i.test(err.githubMessage || '')) return { ok: true, alreadyLinked: true }
      throw err
    }
    return { ok: true }
  }

  /** משימות המשנה של issue (לחישוב התקדמות): [{repo, number, state, stateReason}] */
  async function listSubIssues(repo, number) {
    const list = await read.rest(`${repoPath(repo)}/issues/${number}/sub_issues?per_page=100`)
    return (Array.isArray(list) ? list : []).map((i) => ({
      repo: (/\/repos\/[^/]+\/([^/]+)$/.exec(String(i.repository_url || '')) || [])[1] ?? repo, number: i.number, title: i.title, body: i.body ?? '',
      state: i.state === 'closed' ? 'closed' : 'open', stateReason: i.state_reason ?? null,
    }))
  }

  return { loadRepoFacts, loadIssueFacts, permission, resolveIssueLocation, findIssueByMarker, findCommentByMarker, createIssue, commentOnIssue, addSubIssue, addBlockedBy, listSubIssues }
}
