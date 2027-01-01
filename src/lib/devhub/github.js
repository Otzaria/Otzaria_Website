/**
 * שכבת הקריאה מ-GitHub של אזור המפתחים — צד שרת בלבד, קריאה בלבד (GET ו-GraphQL query; אין שום כתיבה).
 *
 * - fetch והטוקן מוזרקים (בדיקות עם fetch מדומה; אין קריאה לרשת בבדיקות).
 * - מטמון קצר (60 שניות) בזיכרון התהליך, לפי הבקשה עצמה (כתובת / שאילתה), ולא לפי הצופה:
 *   מה שנשמר הוא נתוני GitHub כפי שהטוקן של האתר רואה אותם. הסינון לפי מה שהצופה רשאי לראות
 *   (visibility.js) נעשה אחרי המטמון, בכל בקשה — כך שאין רשומה תלוית-צופה שמשותפת בין משתמשים.
 * - נשמרת ההבטחה (promise) עצמה, כך שבקשות מקבילות לאותו נתון יוצאות פעם אחת; כישלון לא נשמר.
 * - מגבלת קצב (X-RateLimit-*, Retry-After, 429/403): עד זמן האיפוס אין פנייה לרשת, והשגיאה נושאת
 *   kind:'rate-limit' ו-resetAt. 5xx / timeout / רשת: ניסיון חוזר אחד, ואז kind:'unavailable'.
 *   הניסוח בעברית: githubErrors.js.
 */
const API = 'https://api.github.com'
const TIMEOUT_MS = 15_000
export const DEVHUB_CACHE_TTL_MS = 60_000
const CACHE_MAX = 500
const RETRY_DELAY_MS = 500
// מגבלה משנית בלי Retry-After: GitHub ממליץ להמתין לפחות דקה
const SECONDARY_WAIT_MS = 60_000

export class DevhubGithubError extends Error {
  /**
   * @param {string} message
   * @param {number} status  קוד ה-HTTP (0 = לא התקבלה תשובה)
   * @param {{ kind?: 'rate-limit'|'unavailable'|'auth'|'error', resetAt?: number|null, timeout?: boolean }} [info]
   */
  constructor(message, status, { kind, resetAt = null, timeout = false } = {}) {
    super(message)
    this.name = 'DevhubGithubError'
    this.status = status
    this.kind = kind || (status === 401 ? 'auth' : status === 0 || status >= 500 ? 'unavailable' : 'error')
    this.resetAt = resetAt
    this.timeout = timeout
  }
}

/** מטמון TTL קטן עם תקרת גודל (הוותיק ביותר נזרק ראשון) */
export function createTtlCache({ ttlMs = DEVHUB_CACHE_TTL_MS, max = CACHE_MAX, now = Date.now } = {}) {
  const map = new Map()
  return {
    /** הערך השמור (גם promise), או fn() — נשמר עד ttlMs; promise שנדחה נמחק מיד */
    wrap(key, fn, { ttlMs: ttl = ttlMs } = {}) {
      const hit = map.get(key)
      if (hit && hit.expires > now()) return hit.value
      const value = fn()
      map.set(key, { value, expires: now() + ttl })
      if (map.size > max) map.delete(map.keys().next().value)
      if (value && typeof value.then === 'function') value.catch(() => { if (map.get(key)?.value === value) map.delete(key) })
      return value
    },
    clear() { map.clear() },
    get size() { return map.size },
  }
}

const header = (res, name) => (typeof res?.headers?.get === 'function' ? res.headers.get(name) : null)
const intHeader = (res, name) => {
  const v = header(res, name)
  return v != null && /^\d+$/.test(v) ? Number(v) : null
}

/**
 * האם התשובה היא מגבלת קצב, ועד מתי להמתין — לפי התיעוד של GitHub:
 * 429, או 403 עם x-ratelimit-remaining: 0 / retry-after / הודעת "rate limit". בלי זמן ידוע — דקה.
 * @returns {number|null} זמן האיפוס (ms), או null כשאין זו מגבלת קצב
 */
export function rateLimitResetAt(res, data, now) {
  if (res.status !== 429 && res.status !== 403) return null
  const remaining = intHeader(res, 'x-ratelimit-remaining')
  const retryAfter = intHeader(res, 'retry-after')
  const reset = intHeader(res, 'x-ratelimit-reset')
  const byMessage = /rate limit/i.test(String(data?.message || ''))
  if (res.status === 403 && remaining !== 0 && retryAfter == null && !byMessage) return null
  if (retryAfter != null) return now + retryAfter * 1000
  if (remaining === 0 && reset != null) return reset * 1000
  return now + SECONDARY_WAIT_MS
}

/**
 * האם מסמך GraphQL מכיל פעולת mutation (או כל טקסט שעשוי להיקרא כך). בדיקה שמרנית שאינה מסתמכת על תחילת המסמך:
 * הערות (# עד סוף השורה) ומחרוזות ("..." ו-"""...""") מוסרות, ואז כל מופע של המילה mutation, באותיות כלשהן, חוסם —
 * גם אחרי הערה, רווחים, שאילתה אחרת או BOM באותו מסמך. עדיף חסימת שווא (שאילתה עם משתנה בשם mutation) על פני עקיפה.
 * @param {unknown} query
 */
export function containsGraphqlMutation(query) {
  const text = String(query ?? '')
  let out = ''
  let i = 0
  while (i < text.length) {
    const c = text[i]
    if (c === '#') {
      while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i += 1
    } else if (text.startsWith('"""', i)) {
      i += 3
      while (i < text.length) {
        // GraphQL block strings allow an escaped triple quote; it is content, not the closing delimiter.
        if (text.startsWith('\\"""', i)) i += 4
        else if (text.startsWith('"""', i)) { i += 3; break }
        else i += 1
      }
      out += ' '
    } else if (c === '"') {
      i += 1
      while (i < text.length && text[i] !== '"' && text[i] !== '\n') i += text[i] === '\\' ? 2 : 1
      i += 1
      out += ' '
    } else {
      out += c
      i += 1
    }
  }
  return /\bmutation\b/i.test(out)
}

/**
 * @param {{ token: string, fetchImpl?: typeof fetch, cache?: ReturnType<typeof createTtlCache>, userAgent?: string,
 *   now?: () => number, sleep?: (ms:number) => Promise<void> }} opts
 */
export function createDevhubGithub({
  token, fetchImpl = fetch, cache = createTtlCache(), userAgent = 'otzaria-developer-hub',
  now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
  if (!token) throw new Error('GITHUB_DEVHUB_TOKEN missing')
  // מצב מגבלת הקצב, משותף לכל הבקשות של הלקוח (טוקן אחד — מגבלה אחת)
  const rate = { remaining: null, limit: null, resetAt: null, blockedUntil: null }

  async function sendOnce(url, init) {
    let res
    try {
      // Obtain a fresh, short-lived App credential when a read provider is configured.
      const credential = typeof token === 'function' ? await token(url) : token
      if (!credential) throw new Error('GitHub read credential unavailable')
      res = await fetchImpl(url, {
        ...init,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${credential}`,
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': userAgent,
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch (err) {
      const timeout = err?.name === 'TimeoutError' || err?.name === 'AbortError'
      throw new DevhubGithubError(`GitHub request failed: ${err?.message}`, 0, { kind: 'unavailable', timeout })
    }
    let text
    try {
      text = await res.text()
    } catch (err) {
      throw new DevhubGithubError('GitHub response body failed', 0, {
        kind: 'unavailable', timeout: err?.name === 'TimeoutError' || err?.name === 'AbortError',
      })
    }
    let data = null
    try { data = text ? JSON.parse(text) : null } catch {
      // A successful HTML/truncated response is not an empty GitHub result and must not be cached.
      if (res.ok) throw new DevhubGithubError('GitHub returned invalid JSON', res.status, { kind: 'unavailable' })
    }
    if (res.ok && res.status !== 204 && data == null) {
      throw new DevhubGithubError('GitHub returned an empty response', res.status, { kind: 'unavailable' })
    }
    const remaining = intHeader(res, 'x-ratelimit-remaining')
    if (remaining != null) rate.remaining = remaining
    const limit = intHeader(res, 'x-ratelimit-limit')
    if (limit != null) rate.limit = limit
    const reset = intHeader(res, 'x-ratelimit-reset')
    if (reset != null) rate.resetAt = reset * 1000
    const resetAt = rateLimitResetAt(res, data, now())
    if (resetAt != null) {
      rate.blockedUntil = resetAt
      throw new DevhubGithubError(`GitHub rate limit (${res.status}) until ${new Date(resetAt).toISOString()}`, res.status, { kind: 'rate-limit', resetAt })
    }
    return { status: res.status, ok: res.ok, data }
  }

  /**
   * בקשה אחת: בזמן מגבלת קצב — נכשלת מיד בלי לפנות לרשת (backoff עד האיפוס);
   * 5xx או כישלון רשת — ניסיון חוזר אחד אחרי השהיה קצרה.
   */
  async function send(url, init = {}) {
    if (rate.blockedUntil != null) {
      if (now() < rate.blockedUntil) {
        throw new DevhubGithubError('GitHub rate limit: waiting for reset', 429, { kind: 'rate-limit', resetAt: rate.blockedUntil })
      }
      rate.blockedUntil = null
    }
    let lastError = null
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt) await sleep(RETRY_DELAY_MS)
      try {
        const r = await sendOnce(url, init)
        if (r.status < 500) return r
        lastError = new DevhubGithubError(`GitHub ${r.status}: ${r.data?.message || ''}`, r.status, { kind: 'unavailable' })
      } catch (err) {
        if (err?.kind !== 'unavailable') throw err
        lastError = err
      }
    }
    throw lastError
  }

  const fail = (what, r) => new DevhubGithubError(`GitHub ${what} → ${r.status}: ${r.data?.message || ''}`, r.status)

  /** GET ל-REST; path מתחיל ב-/ (למשל /orgs/Otzaria/repos?per_page=100) */
  function rest(path) {
    return cache.wrap(`GET ${path}`, async () => {
      const r = await send(`${API}${path}`)
      if (!r.ok) throw fail(`GET ${path.split('?')[0]}`, r)
      return r.data
    })
  }

  /** כמו rest, אבל 404/403 אינם שגיאה — מחזיר {status, data} (לבדיקת הרשאה). 403 של מגבלת קצב — כן שגיאה */
  function restStatus(path, { ttlMs } = {}) {
    return cache.wrap(`STATUS ${path}`, async () => {
      const r = await send(`${API}${path}`)
      if (!r.ok && r.status !== 404 && r.status !== 403) throw fail(`GET ${path.split('?')[0]}`, r)
      return { status: r.status, data: r.ok ? r.data : null }
    }, ttlMs == null ? undefined : { ttlMs })
  }

  /** GraphQL — שאילתות קריאה בלבד (mutation נדחה כאן, לפני הרשת) */
  function graphql(query, variables = {}) {
    if (containsGraphqlMutation(query)) throw new Error('developer hub is read-only: GraphQL mutations are not allowed')
    return cache.wrap(`GQL ${query}\n${JSON.stringify(variables)}`, async () => {
      const r = await send(`${API}/graphql`, { method: 'POST', body: JSON.stringify({ query, variables }) })
      if (!r.ok) throw fail('GraphQL', r)
      if (r.data?.errors?.length) {
        const first = r.data.errors[0]
        if (first?.type === 'RATE_LIMITED') {
          rate.blockedUntil = rate.resetAt && rate.resetAt > now() ? rate.resetAt : now() + SECONDARY_WAIT_MS
          throw new DevhubGithubError('GitHub GraphQL rate limit', 200, { kind: 'rate-limit', resetAt: rate.blockedUntil })
        }
        throw new DevhubGithubError(`GitHub GraphQL: ${first?.message || ''}`, 422)
      }
      return r.data?.data ?? null
    })
  }

  /** מצב מגבלת הקצב האחרון שנקרא מהכותרות (לאבחון) */
  function rateLimit() {
    return { ...rate }
  }

  /** ביטול כל המטמון — אחרי כתיבה ל-GitHub, כדי שהקריאה הבאה תראה את המצב החדש (ולא תחכה לפקיעת ה-TTL) */
  function invalidate() {
    cache.clear()
  }

  return { rest, restStatus, graphql, rateLimit, invalidate }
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

/**
 * ביטול המטמון המשותף של התהליך אחרי כתיבה מוצלחת ל-GitHub (פעולות אזור המפתחים). בלי לקוח משותף — אין מה לבטל.
 * המטמון הוא בזיכרון התהליך בלבד: בפריסה מרובת תהליכים תהליכים אחרים ימשיכו להציג עד פקיעת ה-TTL (דקה).
 */
export function invalidateDevhubCache() {
  shared?.client.invalidate()
}

/** שם המאגר מתוך repository_url של REST (https://api.github.com/repos/Otzaria/<name>) */
export function repoFromApiUrl(url) {
  const m = /\/repos\/[^/]+\/([^/?#]+)/.exec(String(url || ''))
  return m ? decodeURIComponent(m[1]) : null
}
