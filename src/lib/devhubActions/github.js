/**
 * הקריאה והכתיבה של חבילת הפעולות מול GitHub.
 *
 * קריאה — טרייה תמיד (בלי המטמון של דקה): ההחלטה אם מותר ואם הערך השתנה בידי מישהו אחר חייבת להתבסס על המצב
 * הנוכחי. משתמשת בטוקן הקריאה (GITHUB_DEVHUB_TOKEN) ובשכבה הקיימת (github.js — מגבלת קצב, ניסיון חוזר לקריאה).
 * כתיבה — בטוקן נפרד (GITHUB_DEVHUB_ACTIONS_TOKEN), צעד אחרי צעד, בלי ניסיון חוזר (כתיבה אינה בהכרח אידמפוטנטית).
 * fetch מוזרק: בבדיקות אין רשת, ואין שום כתיבה אמיתית.
 */
import { createDevhubGithub, createTtlCache, DevhubGithubError } from '../devhub/github.js'
import { GITHUB_LOGIN_RE } from '../devhub/visibility.js'
import { issueMetaFromNode } from '../devhub/issueMeta.js'
import { boardFor } from '../devhub/projectBoards.js'
import { AREA_FIELD, EFFORT_FIELD_ID, EFFORT_VALUES, STATUS_FIELD } from '../devhub/projectFields.js'

const EFFORT_FIELD = 'Effort'

const API = 'https://api.github.com'
const TIMEOUT_MS = 20_000

const ISSUE_STATE_QUERY = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){issue(number:$number){
 id number state updatedAt locked repository{name owner{login} isArchived} milestone{number} issueType{name}
 labels(first:100){pageInfo{hasNextPage} nodes{name}} assignees(first:100){pageInfo{hasNextPage} nodes{login}}
 projectItems(first:100){pageInfo{hasNextPage} nodes{id project{id number owner{... on Organization{login}}}
  status:fieldValueByName(name:"${STATUS_FIELD}"){... on ProjectV2ItemFieldSingleSelectValue{name optionId}}
  area:fieldValueByName(name:"${AREA_FIELD}"){... on ProjectV2ItemFieldSingleSelectValue{name optionId}}}}
 issueFieldValues(first:100){pageInfo{hasNextPage} nodes{... on IssueFieldSingleSelectValue{name optionId field{... on IssueFieldSingleSelect{id name}}}}}}}}`

const PR_COMMENT_STATE_QUERY = 'query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){id number state locked repository{name owner{login} isArchived}}}}'

const REPO_ID_QUERY = 'query($owner:String!,$name:String!){repository(owner:$owner,name:$name){id isArchived}}'
// Query the organization's live Issue Field options rather than relying on unverified IDs.
const ISSUE_FIELD_OPTIONS_QUERY = 'query($id:ID!){node(id:$id){... on IssueFieldSingleSelect{id name options{id name}}}}'

const PROJECT_META_QUERY = `query($org:String!,$number:Int!){organization(login:$org){projectV2(number:$number){id
 fields(first:50){nodes{... on ProjectV2SingleSelectField{id name options{id name}}}}}}}`

/** המצב הנוכחי של issue (טהור, מצורת ISSUE_STATE_QUERY) */
export function issueStateFromNode(issue) {
  if (!issue) return null
  if (['labels', 'assignees', 'projectItems', 'issueFieldValues'].some((k) => issue[k]?.pageInfo?.hasNextPage)) {
    throw new DevhubGithubError('Issue state exceeds the safe action limit; update it directly in GitHub', 422)
  }
  const meta = issueMetaFromNode(issue)
  return {
    issueId: issue.id,
    number: issue.number,
    repo: issue.repository?.name ?? null,
    repoOwner: issue.repository?.owner?.login ?? null,
    state: issue.state,
    updatedAt: issue.updatedAt,
    ...(typeof issue.locked === 'boolean' ? { locked: issue.locked } : {}),
    ...(typeof issue.repository?.isArchived === 'boolean' ? { archived: issue.repository.isArchived } : {}),
    labels: (issue.labels?.nodes || []).map((l) => l.name),
    assignees: (issue.assignees?.nodes || []).map((a) => a.login),
    projectItemId: meta.projectItemId,
    status: meta.status,
    area: meta.area,
    priority: meta.priority,
    effort: (issue.issueFieldValues?.nodes || []).find((v) => v?.field?.name === EFFORT_FIELD)?.name ?? null,
    issueType: issue.issueType?.name ?? null,
    milestoneNumber: issue.milestone?.number ?? null,
  }
}

/** מטא-נתוני לוח העבודה: מזהה ה-Project, ולכל שדה בחירה — מזהה ומפת אפשרויות (שם → מזהה) */
export function projectMetaFromNode(project) {
  if (!project?.id) return null
  const fields = {}
  for (const f of project.fields?.nodes || []) {
    if (f?.id && f.options) fields[f.name] = { id: f.id, options: Object.fromEntries(f.options.map((o) => [o.name, o.id])) }
  }
  return { projectId: project.id, fields }
}

/** Parse only the trusted, exact Effort field; unexpected or duplicate option IDs fail closed. */
export function effortOptionsFromNode(field, expectedId = EFFORT_FIELD_ID) {
  if (field?.id !== expectedId || field?.name !== EFFORT_FIELD || !Array.isArray(field.options)) return null
  const options = Object.create(null)
  for (const option of field.options) {
    if (!EFFORT_VALUES.includes(option?.name)) continue
    if (typeof option.id !== 'string' || !/^IFSSO_[A-Za-z0-9_-]+$/.test(option.id)) return null
    if (Object.hasOwn(options, option.name)) return null
    options[option.name] = option.id
  }
  return Object.keys(options).length ? options : null
}

/**
 * @param {{ readToken: string, writeToken?: string|null, fetchImpl?: typeof fetch, org?: string }} opts
 */
export function createActionsGithub({ readToken, writeToken = null, fetchImpl = fetch, org = 'Otzaria' }) {
  // ttlMs: 0 — בלי מטמון: כל קריאה יוצאת ל-GitHub
  const read = createDevhubGithub({ token: readToken, fetchImpl, cache: createTtlCache({ ttlMs: 0 }), userAgent: 'otzaria-developer-hub-actions' })

  async function loadIssueState(repo, number) {
    const data = await read.graphql(ISSUE_STATE_QUERY, { owner: org, name: repo, number })
    return issueStateFromNode(data?.repository?.issue)
  }

  async function loadPrCommentState(repo, number) {
    const data = await read.graphql(PR_COMMENT_STATE_QUERY, { owner: org, name: repo, number })
    const pr = data?.repository?.pullRequest
    if (!pr?.id || !pr.repository?.name || !pr.repository?.owner?.login) return null
    return { issueId: pr.id, number: pr.number, repo: pr.repository.name, repoOwner: pr.repository.owner.login,
      state: pr.state, locked: pr.locked, archived: pr.repository.isArchived }
  }

  async function repositoryId(name) {
    const data = await read.graphql(REPO_ID_QUERY, { owner: org, name })
    return data?.repository?.isArchived ? null : data?.repository?.id ?? null
  }

  /** הפעולות כותבות רק ל-issues, ולכן תמיד לוח ה-Issues. מזהה שאינו זה שבתצורה = null, והפעולה נכשלת סגור (project_meta). */
  async function projectMeta() {
    const board = boardFor('issue')
    const data = await read.graphql(PROJECT_META_QUERY, { org, number: board.number })
    const meta = projectMetaFromNode(data?.organization?.projectV2)
    return meta && board.id && meta.projectId !== board.id ? null : meta
  }

  /** Live GitHub metadata for the organization's Effort Issue Field. Read-only; errors stop the action before any mutation. */
  async function issueFieldOptions() {
    const result = await read.graphql(ISSUE_FIELD_OPTIONS_QUERY, { id: EFFORT_FIELD_ID })
    return effortOptionsFromNode(result?.node)
  }

  /** ההרשאה של login במאגר (role_name: read/triage/write/maintain/admin), או null כשאין */
  async function permission(repo, login) {
    const r = await read.restStatus(`/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/collaborators/${encodeURIComponent(login)}/permission`)
    if (r.status !== 200) return null
    return r.data?.role_name || r.data?.permission || null
  }

  /**
   * ה-login הנוכחי של חשבון GitHub לפי המזהה המספרי היציב (ה-login ניתן לשינוי; מזהה לא).
   * null כשהחשבון לא קיים/נמחק או שהתשובה אינה תקינה — הקורא נכשל סגור. שגיאות רשת/מגבלה נזרקות.
   */
  async function loginForId(id) {
    if (!Number.isSafeInteger(id) || id <= 0) return null
    const r = await read.restStatus(`/user/${id}`)
    if (r.status !== 200 || r.data?.id !== id || typeof r.data.login !== 'string' || !GITHUB_LOGIN_RE.test(r.data.login)) return null
    return r.data.login
  }

  async function write(url, init) {
    if (!writeToken) throw new DevhubGithubError('GITHUB_DEVHUB_ACTIONS_TOKEN missing', 0, { kind: 'auth' })
    let res
    try {
      res = await fetchImpl(url, {
        ...init,
        headers: {
          Accept: 'application/vnd.github+json', Authorization: `Bearer ${writeToken}`, 'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'otzaria-developer-hub-actions', ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch (err) {
      throw new DevhubGithubError(`GitHub write failed: ${err?.message}`, 0, { kind: 'unavailable', timeout: err?.name === 'TimeoutError' })
    }
    let text
    try { text = await res.text() } catch { throw new DevhubGithubError('GitHub write response was interrupted; verify the result before retrying', 0, { kind: 'unavailable' }) }
    let data = null
    try { data = text ? JSON.parse(text) : null } catch {
      if (res.ok) throw new DevhubGithubError('GitHub write returned invalid JSON; verify the result before retrying', 0, { kind: 'unavailable' })
    }
    if (res.ok && init.method !== 'DELETE' && (!data || typeof data !== 'object')) throw new DevhubGithubError('GitHub write returned no result', 0, { kind: 'unavailable' })
    if (!res.ok) throw new DevhubGithubError(`GitHub write ${res.status}: ${data?.message || ''}`, res.status)
    if (data?.errors?.length) throw new DevhubGithubError(`GitHub GraphQL: ${data.errors[0]?.message || ''}`, 422)
    return data
  }

  const pick = (obj, path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj)

  /** ביצוע צעדי GitHub בתוכנית, לפי הסדר; ערך {fromStep, path} נלקח מתוצאת צעד קודם */
  async function execute(steps) {
    const results = {}
    const done = []
    try {
    for (const step of steps) {
      if (step.kind === 'graphql') {
        const variables = Object.fromEntries(Object.entries(step.variables).map(([k, v]) => [k, v && typeof v === 'object' && v.fromStep ? pick(results[v.fromStep], v.path) : v]))
        const data = await write(`${API}/graphql`, { method: 'POST', body: JSON.stringify({ query: step.query, variables }) })
        if (!data?.data || Object.values(data.data).every((value) => value == null)) throw new DevhubGithubError('GitHub mutation returned no result; verify the operation before retrying', 0, { kind: 'unavailable' })
        if (step.id) results[step.id] = data.data
      } else if (step.kind === 'rest') {
        const result = await write(`${API}${step.path}`, { method: step.method, body: step.body ? JSON.stringify(step.body) : undefined })
        if (step.verifyAssignee && !result?.assignees?.some((a) => a.login?.toLowerCase() === step.verifyAssignee.toLowerCase())) {
          throw new DevhubGithubError('GitHub did not assign the requested user', 422)
        }
      } else continue
      done.push(step.description)
    }
    } catch (error) {
      // כמה צעדים כבר נשלחו בהצלחה — מי שמטפל בשגיאה צריך לדעת אם הכתיבה בוצעה בחלקה
      if (error && typeof error === 'object') error.stepsDone = done.length
      throw error
    }
    return done
  }

  return { loadIssueState, loadPrCommentState, repositoryId, projectMeta, issueFieldOptions, permission, loginForId, execute }
}
