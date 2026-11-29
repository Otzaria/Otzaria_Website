/**
 * שכבת הקריאה מ-GitHub של אזור המפתחים — צד שרת בלבד, קריאה בלבד (GET ו-GraphQL query; אין שום כתיבה).
 *
 * - fetch והטוקן מוזרקים (בדיקות עם fetch מדומה; אין קריאה לרשת בבדיקות).
 * - מטמון קצר (60 שניות) בזיכרון התהליך, לפי הבקשה עצמה (כתובת / שאילתה), ולא לפי הצופה:
 *   מה שנשמר הוא נתוני GitHub כפי שהטוקן של האתר רואה אותם. הסינון לפי מה שהצופה רשאי לראות
 *   (visibility.js) נעשה אחרי המטמון, בכל בקשה — כך שאין רשומה תלוית-צופה שמשותפת בין משתמשים.
 * - נשמרת ההבטחה (promise) עצמה, כך שבקשות מקבילות לאותו נתון יוצאות פעם אחת; כישלון לא נשמר.
 */
const API = 'https://api.github.com'
const TIMEOUT_MS = 15_000
export const DEVHUB_CACHE_TTL_MS = 60_000
const CACHE_MAX = 500

export class DevhubGithubError extends Error {
  constructor(message, status) {
    super(message)
    this.name = 'DevhubGithubError'
    this.status = status
  }
}

/** מטמון TTL קטן עם תקרת גודל (הוותיק ביותר נזרק ראשון) */
export function createTtlCache({ ttlMs = DEVHUB_CACHE_TTL_MS, max = CACHE_MAX, now = Date.now } = {}) {
  const map = new Map()
  return {
    /** הערך השמור (גם promise), או fn() — נשמר עד ttlMs; promise שנדחה נמחק מיד */
    wrap(key, fn) {
      const hit = map.get(key)
      if (hit && hit.expires > now()) return hit.value
      const value = fn()
      map.set(key, { value, expires: now() + ttlMs })
      if (map.size > max) map.delete(map.keys().next().value)
      if (value && typeof value.then === 'function') value.catch(() => { if (map.get(key)?.value === value) map.delete(key) })
      return value
    },
    clear() { map.clear() },
    get size() { return map.size },
  }
}

/**
 * @param {{ token: string, fetchImpl?: typeof fetch, cache?: ReturnType<typeof createTtlCache>, userAgent?: string }} opts
 */
export function createDevhubGithub({ token, fetchImpl = fetch, cache = createTtlCache(), userAgent = 'otzaria-developer-hub' }) {
  if (!token) throw new Error('GITHUB_DEVHUB_TOKEN missing')

  async function send(url, init = {}) {
    let res
    try {
      res = await fetchImpl(url, {
        ...init,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': userAgent,
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch (err) {
      throw new DevhubGithubError(`GitHub request failed: ${err?.message}`, 0)
    }
    const text = await res.text()
    let data = null
    try { data = text ? JSON.parse(text) : null } catch { /* גוף שאינו JSON */ }
    return { status: res.status, ok: res.ok, data }
  }

  /** GET ל-REST; path מתחיל ב-/ (למשל /orgs/Otzaria/repos?per_page=100) */
  function rest(path) {
    return cache.wrap(`GET ${path}`, async () => {
      const r = await send(`${API}${path}`)
      if (!r.ok) throw new DevhubGithubError(`GitHub GET ${path.split('?')[0]} → ${r.status}: ${r.data?.message || ''}`, r.status)
      return r.data
    })
  }

  /** כמו rest, אבל 404/403 אינם שגיאה — מחזיר {status, data} (לבדיקת הרשאה) */
  function restStatus(path) {
    return cache.wrap(`STATUS ${path}`, async () => {
      const r = await send(`${API}${path}`)
      if (!r.ok && r.status !== 404 && r.status !== 403) {
        throw new DevhubGithubError(`GitHub GET ${path.split('?')[0]} → ${r.status}: ${r.data?.message || ''}`, r.status)
      }
      return { status: r.status, data: r.ok ? r.data : null }
    })
  }

  /** GraphQL — שאילתות קריאה בלבד (mutation נדחה כאן, לפני הרשת) */
  function graphql(query, variables = {}) {
    if (/^\s*mutation\b/i.test(query)) throw new Error('developer hub is read-only: GraphQL mutations are not allowed')
    return cache.wrap(`GQL ${query}\n${JSON.stringify(variables)}`, async () => {
      const r = await send(`${API}/graphql`, { method: 'POST', body: JSON.stringify({ query, variables }) })
      if (!r.ok) throw new DevhubGithubError(`GitHub GraphQL → ${r.status}: ${r.data?.message || ''}`, r.status)
      if (r.data?.errors?.length) throw new DevhubGithubError(`GitHub GraphQL: ${r.data.errors[0]?.message || ''}`, 422)
      return r.data?.data ?? null
    })
  }

  return { rest, restStatus, graphql }
}

// ===== מופע משותף לשרת =====
// מופע אחד לכל טוקן (בפועל — אחד), כדי שהמטמון יהיה משותף לכל הבקשות של התהליך.
let shared = null

/** הלקוח המשותף, או null כשאין טוקן ("לא מוגדר") */
export function getDevhubGithub(config) {
  if (!config?.token) return null
  if (!shared || shared.token !== config.token) shared = { token: config.token, client: createDevhubGithub({ token: config.token }) }
  return shared.client
}

/** שם המאגר מתוך repository_url של REST (https://api.github.com/repos/Otzaria/<name>) */
export function repoFromApiUrl(url) {
  const m = /\/repos\/[^/]+\/([^/?#]+)/.exec(String(url || ''))
  return m ? decodeURIComponent(m[1]) : null
}
