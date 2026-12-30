/**
 * קריאה בלבד מ-GitHub (REST). שני חלקים:
 *  1. transport: `get(path) -> {status, headers, body}`. המימוש של ה-CLI משתמש ב-`gh api -i -X GET` (ghArgs נבדק בטסט:
 *     תמיד `-X GET`, לעולם לא -f/-F/--input/--method). transport אחר (טוקן התקנה) מסופק על ידי הפריסה.
 *  2. reader: דפדוף, נרמול ל-IngestItem, ובדיקת מכסה (x-ratelimit-remaining).
 *
 * ה-reader אינו מכיר שום מתודה אחרת מ-GET. `assertReadOnlyTransport` עוטף כל transport ומסרב לכל דבר אחר.
 */
import { execFileSync } from 'node:child_process'
import { ISSUE_PROGRESS_QUERY, issueProgressFromNode } from './issueProgress.js'
import { normalizeItem, normalizeRepo, isPullRequestIssue } from './items.js'
import { PR_SIGNALS_ONE_QUERY, PR_SIGNALS_QUERY, assertQueryOnly, derivePrSignals } from './prSignals.js'

export class GithubReadError extends Error {
  constructor(code, message, extra = {}) { super(message); this.name = 'GithubReadError'; this.code = code; Object.assign(this, extra) }
}

/** ארגומנטי gh לקריאה: תמיד GET מפורש. הנתיב חייב להתחיל ב-/ ואסור שיכיל רווחים/תווי בקרה. */
export function ghArgs(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || /[\s\u0000-\u001f]/.test(path)) throw new TypeError(`ghArgs: bad path ${String(path).slice(0, 60)}`)
  return ['api', '-i', '-X', 'GET', path]
}

export function parseHttpResponse(raw) {
  const text = String(raw)
  const sep = text.search(/\r?\n\r?\n/)
  const head = sep === -1 ? text : text.slice(0, sep)
  const bodyText = sep === -1 ? '' : text.slice(sep).replace(/^\r?\n\r?\n/, '')
  const lines = head.split(/\r?\n/)
  const status = Number(/^HTTP\/[\d.]+\s+(\d{3})/.exec(lines[0] ?? '')?.[1] ?? 0)
  const headers = {}
  for (const l of lines.slice(1)) { const i = l.indexOf(':'); if (i > 0) headers[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim() }
  let body = null
  if (bodyText.trim()) { try { body = JSON.parse(bodyText) } catch { body = null } }
  return { status, headers, body }
}

/** transport אמיתי על gh CLI. קורא בלבד. */
export function createGhTransport({ env = process.env, exec = execFileSync, onRequest } = {}) {
  return {
    async get(path) {
      const args = ghArgs(path)
      onRequest?.({ method: 'GET', path })
      let out
      try { out = exec('gh', args, { env: { ...env, GODEBUG: 'x509negativeserial=1' }, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }).toString() }
      catch (e) { out = String(e.stdout ?? '') ; if (!out) throw new GithubReadError('transport', String(e.stderr || e.message).slice(0, 300)) }
      return parseHttpResponse(out)
    },
  }
}

/**
 * transport של GraphQL לקריאה בלבד על gh CLI: `gh api graphql -i -f query=... -f var=...`. GitHub מקבל שאילתות GraphQL רק ב-POST
 * (זה פרוטוקול, לא כתיבה), לכן השומר האמיתי הוא assertQueryOnly: כל מסמך שאינו שאילתה בודדת נדחה לפני השליחה.
 * הטוקן והמשתנים אינם נרשמים. מספר הבקשות נספר בנפרד מ-GET (counts.GRAPHQL_QUERY).
 */
export function createGhGraphqlTransport({ env = process.env, exec = execFileSync, onRequest } = {}) {
  return {
    async query(doc, variables = {}) {
      assertQueryOnly(doc)
      const args = ['api', 'graphql', '-i', '-f', `query=${doc}`]
      for (const [k, v] of Object.entries(variables)) {
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) throw new TypeError(`graphql: bad variable name ${k}`)
        if (v == null) continue
        args.push(typeof v === 'number' ? '-F' : '-f', `${k}=${v}`)
      }
      onRequest?.({ method: 'GRAPHQL_QUERY' })
      let out
      try { out = exec('gh', args, { env: { ...env, GODEBUG: 'x509negativeserial=1' }, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }).toString() }
      catch (e) { out = String(e.stdout ?? ''); if (!out) throw new GithubReadError('transport', String(e.stderr || e.message).slice(0, 300)) }
      return parseHttpResponse(out)
    },
  }
}

/** עוטף transport של GraphQL: רק query, עם שומר שאילתה בלבד ומונה. */
export function assertReadOnlyGraphql(inner) {
  if (typeof inner?.query !== 'function') throw new TypeError('graphql transport must expose query(doc, variables)')
  const counts = { GRAPHQL_QUERY: 0 }
  return { query: async (doc, vars) => { assertQueryOnly(doc); counts.GRAPHQL_QUERY += 1; return inner.query(doc, vars) }, counts }
}

/** עוטף transport: רק get; כל שיטה אחרת לא קיימת. מונה בקשות לפי מתודה (הוכחה שהרצה הייתה GET בלבד). */
export function assertReadOnlyTransport(inner) {
  if (typeof inner?.get !== 'function') throw new TypeError('transport must expose get(path)')
  const counts = { GET: 0 }
  return { get: async (path) => { counts.GET += 1; return inner.get(path) }, counts }
}

const nextLink = (headers) => /<[^>]*[?&]page=(\d+)[^>]*>;\s*rel="next"/.exec(headers.link ?? '')?.[1]

const repoRawFromRec = (r) => ({ node_id: r.nodeId, id: r.id, name: r.name, full_name: r.fullName, owner: { login: r.fullName.split('/')[0] }, private: r.private, fork: r.fork, archived: r.archived })

const TRANSIENT = new Set(['transport', 'SERVER_ERROR'])

/**
 * @param {{get:Function}} transport
 * @param {{quotaFraction?:number, gql?:{query:Function}|null, retries?:number, sleep?:(ms:number)=>Promise<void>, org?:string}} [opts]
 *   retries: ניסיונות חוזרים לכשל זמני (transport / 5xx) בתוך בקשה אחת. gql: transport של שאילתות לשדות ה-PR (אופציונלי).
 */
export function createGithubReader(transport, { quotaFraction = 0.2, gql = null, retries = 3, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), org = 'Otzaria', clock = Date.now } = {}) {
  const rate = { limit: null, remaining: null, reset: null }
  let requests = 0
  let gqlRemaining = null // מכסת GraphQL נפרדת ממכסת ה-REST (core)
  let gqlReset = null
  const track = (h) => {
    if (h['x-ratelimit-limit']) { rate.limit = Number(h['x-ratelimit-limit']); rate.remaining = Number(h['x-ratelimit-remaining']); rate.reset = Number(h['x-ratelimit-reset']) }
  }
  async function get(path) {
    for (let attempt = 0; ; attempt++) {
      try { return await getOnce(path) } catch (e) {
        if (!TRANSIENT.has(e.code) || attempt >= retries) throw e
        await sleep(1000 * 2 ** attempt)
      }
    }
  }
  async function getOnce(path) {
    requests += 1
    const r = await transport.get(path)
    track(r.headers)
    if (r.status === 403 || r.status === 429) {
      const limited = r.headers['x-ratelimit-remaining'] === '0' || r.status === 429 || /rate limit/i.test(r.body?.message ?? '')
      if (limited) throw new GithubReadError('RATE_LIMITED', 'GitHub rate limit', { status: r.status, retryAfterSec: Number(r.headers['retry-after'] ?? 0) || null, resetAt: rate.reset })
      throw new GithubReadError('FORBIDDEN', `403 ${path}`, { status: 403 })
    }
    if (r.status >= 500) throw new GithubReadError('SERVER_ERROR', `${r.status} ${path}`, { status: r.status })
    return r
  }
  async function runQuery(doc, vars) {
    for (let attempt = 0; ; attempt++) {
      try {
        requests += 1
        const r = await gql.query(doc, vars)
        if (r.status === 403 || r.status === 429) throw new GithubReadError('RATE_LIMITED', 'GitHub graphql rate limit', { status: r.status, retryAfterSec: Number(r.headers?.['retry-after'] ?? 0) || null })
        if (r.status >= 500) throw new GithubReadError('SERVER_ERROR', `graphql ${r.status}`, { status: r.status })
        const errs = r.body?.errors ?? []
        if (errs.some((e) => /rate limit/i.test(e.message ?? '') || e.type === 'RATE_LIMITED')) throw new GithubReadError('RATE_LIMITED', 'GitHub graphql rate limit')
        if (r.status !== 200 || !r.body?.data) throw new GithubReadError('BAD_RESPONSE', `graphql status ${r.status}`, { status: r.status })
        if (r.body.data.rateLimit) {
          gqlRemaining = r.body.data.rateLimit.remaining
          gqlReset = Date.parse(r.body.data.rateLimit.resetAt) || null
        }
        // NOT_FOUND על מאגר שאין גישה אליו: data.repository=null, לא כשל
        return r.body.data
      } catch (e) {
        if (!TRANSIENT.has(e.code) || attempt >= retries) throw e
        await sleep(1000 * 2 ** attempt)
      }
    }
  }
  const lowRestQuota = () => rate.limit != null && rate.remaining < rate.limit * quotaFraction &&
    (!rate.reset || clock() < rate.reset * 1000)
  const lowGraphqlQuota = () => gqlRemaining != null && gqlRemaining < 5000 * quotaFraction &&
    (!gqlReset || clock() < gqlReset)
  const lowQuota = () => lowRestQuota() || lowGraphqlQuota()

  return {
    get rate() { return { ...rate, graphqlRemaining: gqlRemaining } },
    get requests() { return requests },
    lowQuota,

    /** כל מאגרי הארגון. complete=false אם דפדוף נכשל באמצע (אסור להסיק "חסר" מרשימה חלקית). */
    async listOrgRepos(org, { maxPages = 50 } = {}) {
      const repos = []
      let page = 1
      for (let i = 0; i < maxPages; i++) {
        let r
        try { r = await get(`/orgs/${encodeURIComponent(org)}/repos?type=all&per_page=100&page=${page}`) } catch (e) { return { repos, complete: false, error: e.code ?? e.message } }
        if (r.status !== 200 || !Array.isArray(r.body)) return { repos, complete: false, error: `status ${r.status}` }
        repos.push(...r.body.map(normalizeRepo))
        const n = nextLink(r.headers)
        if (!n) return { repos, complete: true }
        page = Number(n)
      }
      return { repos, complete: false, error: 'max_pages' }
    },

    /** GET /repositories/{id}: לבדיקת מאגר שנעלם מהרשימה (הועבר/נמחק/אובדן הרשאה). */
    async getRepoById(id) {
      const r = await get(`/repositories/${Number(id)}`)
      if (r.status === 200 && r.body) return { status: 200, ownerLogin: r.body.owner?.login ?? null, fullName: r.body.full_name }
      return { status: r.status }
    },

    /**
     * עמוד של פריטים. kind=issue|pr, state=open|closed, since (ISO) לסגורים/שינויים, stopBefore (ms): מפסיק לדפדף ב-PRs
     * סגורים כשהמיון (updated desc) עבר את החלון.
     * @returns {{items:object[], hasNext:boolean, gone?:boolean}}
     */
    async listItems(repoRec, { kind, state = 'open', page = 1, since = null, stopBefore = null }) {
      const base = `/repos/${repoRec.fullName}`
      const q = kind === 'issue'
        ? `${base}/issues?state=${state}&per_page=100&page=${page}&sort=${state === 'open' ? 'created' : 'updated'}&direction=${state === 'open' ? 'asc' : 'desc'}${since ? `&since=${encodeURIComponent(since)}` : ''}`
        : `${base}/pulls?state=${state}&per_page=100&page=${page}&sort=${state === 'open' ? 'created' : 'updated'}&direction=${state === 'open' ? 'asc' : 'desc'}`
      const r = await get(q)
      if (r.status === 404 || r.status === 410) return { items: [], hasNext: false, gone: true }
      if (r.status !== 200 || !Array.isArray(r.body)) throw new GithubReadError('BAD_RESPONSE', `status ${r.status} ${base}`, { status: r.status })
      const rr = repoRawFromRec(repoRec)
      let raws = kind === 'issue' ? r.body.filter((x) => !isPullRequestIssue(x)) : r.body
      let hasNext = Boolean(nextLink(r.headers))
      if (kind === 'pr' && stopBefore != null && raws.length) {
        const last = Date.parse(raws[raws.length - 1].updated_at)
        if (last < stopBefore) hasNext = false
        raws = raws.filter((x) => Date.parse(x.updated_at) >= stopBefore)
      }
      return { items: raws.map((x) => normalizeItem(kind, x, kind === 'pr' ? x.base?.repo ?? rr : rr)), hasNext }
    },

    /** פריט בודד לפי מספר (לאימות מצב אמיתי). null אם נעלם. */
    async getItem(repoRec, kind, number) {
      const r = await get(`/repos/${repoRec.fullName}/${kind === 'issue' ? 'issues' : 'pulls'}/${Number(number)}`)
      if ([301, 404, 410].includes(r.status)) return null
      if (r.status !== 200 || !r.body) throw new GithubReadError('BAD_RESPONSE', `status ${r.status}`, { status: r.status })
      if (kind === 'issue' && isPullRequestIssue(r.body)) return null
      const item = normalizeItem(kind, r.body, kind === 'pr' ? r.body.base?.repo : repoRawFromRec(repoRec))
      // issue שהועבר: GitHub מפנה את הכתובת הישנה ל-issue החדש (מזהה אחר, מאגר אחר). movedTo = שם המאגר החדש.
      const at = kind === 'issue' ? /\/repos\/([^/]+\/[^/]+)$/.exec(r.body.repository_url ?? '')?.[1] : null
      return at && at.toLowerCase() !== repoRec.fullName.toLowerCase() ? { ...item, movedTo: at } : item
    },

    /** האם יש transport של שאילתות לשדות ה-PR (CI, סקירה, התנגשויות). */
    get hasSignals() { return Boolean(gql) },

    /**
     * שדות ה-PR (CI, סקירה, מבקשי סקירה, mergeable, איסויים מקושרים) לכל ה-PRs הפתוחים של מאגר, בעימוד של 50.
     * @returns {Promise<Map<string, object>>} nodeId ← derivePrSignals. מאגר ללא גישה: מפה ריקה.
     */
    async listPrSignals(repoRec, { maxPages = 60 } = {}) {
      if (!gql) throw new GithubReadError('NO_GRAPHQL', 'no graphql transport configured')
      const [owner, name] = repoRec.fullName.split('/')
      const out = new Map()
      let after = null
      for (let i = 0; i < maxPages; i++) {
        const data = await runQuery(PR_SIGNALS_QUERY, { owner, name, after })
        const conn = data.repository?.pullRequests
        if (!conn) return out
        for (const n of conn.nodes ?? []) if (n?.id) out.set(n.id, derivePrSignals(n, { org }))
        if (!conn.pageInfo?.hasNextPage) return out
        after = conn.pageInfo.endCursor
      }
      throw new GithubReadError('MAX_PAGES', 'pr signals: too many pages')
    },

    /** שדות PR בודד (לאירוע webhook). null אם נעלם. */
    async getPrSignals(repoRec, number) {
      if (!gql) throw new GithubReadError('NO_GRAPHQL', 'no graphql transport configured')
      const [owner, name] = repoRec.fullName.split('/')
      const data = await runQuery(PR_SIGNALS_ONE_QUERY, { owner, name, number: Number(number) })
      const n = data.repository?.pullRequest
      return n?.id ? { nodeId: n.id, signals: derivePrSignals(n, { org }) } : null
    },

    async getIssueProgress(repoRec, item, projectNumber) {
      if (!gql) return null
      if (lowGraphqlQuota()) return undefined // Pause queued checks until the GraphQL budget resets.
      const [owner, name] = repoRec.fullName.split('/')
      const data = await runQuery(ISSUE_PROGRESS_QUERY, { owner, name, number: item.number })
      return issueProgressFromNode(data.repository?.issue, item, { org, number: projectNumber })
    },

    /** פריטי Project קיימים (REST, קריאה בלבד): מחזיר nodeIds של התוכן. */
    async listProjectContentIds(org, number, { maxPages = 100 } = {}) {
      const ids = new Set(); let after = null
      for (let i = 0; i < maxPages; i++) {
        const r = await get(`/orgs/${encodeURIComponent(org)}/projectsV2/${Number(number)}/items?per_page=100${after ? `&after=${encodeURIComponent(after)}` : ''}`)
        if (r.status !== 200 || !Array.isArray(r.body)) throw new GithubReadError('BAD_RESPONSE', `project items status ${r.status}`, { status: r.status })
        for (const it of r.body) if (it.content?.node_id) ids.add(it.content.node_id)
        const m = /<[^>]*[?&]after=([^&>]+)[^>]*>;\s*rel="next"/.exec(r.headers.link ?? '')
        if (!m) return ids
        after = decodeURIComponent(m[1])
      }
      throw new GithubReadError('MAX_PAGES', 'project items: too many pages')
    },
  }
}
