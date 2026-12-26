/**
 * הזדהות כ-GitHub App (במקום טוקן Owner): JWT חתום RS256 (תוקף עד 9 דקות) ← טוקן התקנה (עד שעה, מוחזר ממטמון עד דקה לפני
 * פקיעה) ← transports לשירות (קריאת REST, שאילתות GraphQL, ו-graphql ל-writer). בלי תלויות חיצוניות: node:crypto ו-fetch.
 * המפתח הפרטי מגיע מבחוץ (משתנה סביבה / secret manager), לא נשמר ולא נרשם. fetch מוזרק (בבדיקות: מדומה). רק https://api.github.com.
 * שום דבר כאן לא רץ בלי שהפריסה מחברת אותו, ולא נוצרה אפליקציה.
 */
import crypto from 'node:crypto'
import { GithubReadError } from './githubRead.js'

const API = 'https://api.github.com'
const b64 = (b) => Buffer.from(b).toString('base64url')

/** JWT של האפליקציה. iat מוקדם ב-60 שניות (סטיית שעון), פקיעה 9 דקות (המקסימום של GitHub הוא 10). */
export function createAppJwt({ appId, privateKey, now = Date.now() }) {
  if (!/^\d{1,12}$/.test(String(appId ?? ''))) throw new TypeError('appId must be numeric')
  if (typeof privateKey !== 'string' || !privateKey.includes('PRIVATE KEY')) throw new TypeError('privateKey must be a PEM string')
  const iat = Math.floor(now / 1000) - 60
  const head = b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const body = b64(JSON.stringify({ iat, exp: iat + 9 * 60 + 60, iss: String(appId) }))
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${head}.${body}`), privateKey)
  return `${head}.${body}.${b64(sig)}`
}

/**
 * מקור טוקן התקנה עם מטמון. הטוקן בזיכרון בלבד.
 * @param {{appId:string|number, installationId:string|number, privateKey:string, fetch?:typeof fetch, clock?:()=>number}} o
 */
export function createInstallationAuth({ appId, installationId, privateKey, fetch: f = globalThis.fetch, clock = Date.now }) {
  if (!/^\d{1,12}$/.test(String(installationId ?? ''))) throw new TypeError('installationId must be numeric')
  let cached = null
  return {
    async getToken() {
      if (cached && cached.expiresAt - clock() > 60 * 1000) return cached.token
      const jwt = createAppJwt({ appId, privateKey, now: clock() })
      const res = await f(`${API}/app/installations/${installationId}/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}`, accept: 'application/vnd.github+json', 'user-agent': 'otzaria-project-sync' } })
      if (res.status !== 201) throw new GithubReadError('APP_AUTH_FAILED', `installation token request failed (${res.status})`, { status: res.status })
      const body = await res.json()
      if (typeof body?.token !== 'string' || !body.expires_at) throw new GithubReadError('APP_AUTH_FAILED', 'installation token response malformed')
      cached = { token: body.token, expiresAt: Date.parse(body.expires_at) }
      return cached.token
    },
    invalidate() { cached = null },
  }
}

const headersToObject = (h) => { const o = {}; h?.forEach?.((v, k) => { o[k.toLowerCase()] = v }); return o }

async function call(f, getToken, url, init) {
  let res
  try { res = await f(url, { ...init, headers: { ...init.headers, authorization: `Bearer ${await getToken()}`, accept: 'application/vnd.github+json', 'user-agent': 'otzaria-project-sync' } }) } catch (e) {
    if (e instanceof GithubReadError) throw e
    throw new GithubReadError('transport', String(e.message).slice(0, 200))
  }
  let body = null
  try { body = await res.json() } catch { body = null }
  return { status: res.status, headers: headersToObject(res.headers), body }
}

/** transport קריאה (get) בטוקן התקנה. רק נתיבים של api.github.com, רק GET. */
export function createTokenTransport({ getToken, fetch: f = globalThis.fetch }) {
  return {
    async get(path) {
      if (typeof path !== 'string' || !path.startsWith('/') || /[\s\u0000-\u001f]/.test(path)) throw new TypeError(`get: bad path ${String(path).slice(0, 60)}`)
      return call(f, getToken, `${API}${path}`, { method: 'GET', headers: {} })
    },
  }
}

/** transport של שאילתות GraphQL (לקריאה בלבד; assertReadOnlyGraphql עוטף אותו). */
export function createTokenGraphqlQuery({ getToken, fetch: f = globalThis.fetch }) {
  return { async query(doc, variables = {}) { return call(f, getToken, `${API}/graphql`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: doc, variables }) }) } }
}

/** `graphql(query, variables)` ל-githubWriter: מחזיר data, זורק על שגיאה (FORBIDDEN/NOT_FOUND = קבוע; 429/secondary = מכסה). */
export function createTokenGraphqlWriter({ getToken, fetch: f = globalThis.fetch }) {
  return async (query, variables) => {
    const r = await call(f, getToken, `${API}/graphql`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query, variables }) })
    if (r.status === 429 || (r.status === 403 && /rate limit|secondary/i.test(r.body?.message ?? ''))) { const e = new Error('rate limited'); e.code = 'RATE_LIMITED'; e.retryAfterSec = Number(r.headers['retry-after']) || 60; throw e }
    if (r.status >= 500) { const e = new Error(`server ${r.status}`); e.code = 'SERVER_ERROR'; throw e }
    if (r.status !== 200 || !r.body) { const e = new Error(`graphql status ${r.status}`); e.code = r.status === 403 ? 'FORBIDDEN' : r.status === 404 ? 'NOT_FOUND' : 'BAD_RESPONSE'; throw e }
    if (r.body.errors?.length) { const t = r.body.errors[0]; const e = new Error(String(t.message ?? 'graphql error').slice(0, 200)); e.code = t.type ?? 'GRAPHQL_ERROR'; throw e }
    return r.body.data
  }
}
