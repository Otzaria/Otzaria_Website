/**
 * עמידות שכבת הקריאה מ-GitHub: מגבלת קצב (כותרות X-RateLimit, Retry-After, 429/403), המתנה עד האיפוס בלי
 * לפנות שוב לרשת, ניסיון חוזר אחד ל-5xx/רשת, סיווג השגיאה והודעה בעברית. fetch מדומה — אין רשת.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDevhubGithub, createTtlCache, DevhubGithubError } from './github.js'
import { describeGithubError, githubErrorInfo } from './githubErrors.js'

function fakeFetch(handler) {
  const calls = []
  const impl = async (url, init = {}) => {
    calls.push({ url, init })
    const r = await handler(url, init, calls.length)
    if (r instanceof Error) throw r
    const { status = 200, body = {}, headers = {} } = r
    const h = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]))
    return { status, ok: status >= 200 && status < 300, headers: { get: (k) => h.get(k.toLowerCase()) ?? null }, text: async () => JSON.stringify(body) }
  }
  return { impl, calls }
}

const noSleep = async () => {}

test('restStatus: 403 של מגבלת קצב אינו "אין הרשאה" — נזרקת שגיאת rate-limit', async () => {
  const now = 1_700_000_000_000
  const { impl } = fakeFetch(() => ({ status: 403, body: { message: 'API rate limit exceeded' }, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(now / 1000 + 120) } }))
  const gh = createDevhubGithub({ token: 't', fetchImpl: impl, now: () => now, sleep: noSleep })
  await assert.rejects(gh.restStatus('/repos/Otzaria/x/collaborators/a/permission'), (e) => e instanceof DevhubGithubError && e.kind === 'rate-limit' && e.resetAt === now + 120_000)
})

test('אחרי מגבלת קצב: אין פנייה לרשת עד זמן האיפוס, גם לנתיב אחר; אחרי האיפוס — חוזרים', async () => {
  let now = 1_700_000_000_000
  const reset = now / 1000 + 60
  const { impl, calls } = fakeFetch((url) => (url.endsWith('/first')
    ? { status: 403, body: { message: 'API rate limit exceeded' }, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) } }
    : { body: { ok: 1 }, headers: { 'x-ratelimit-remaining': '4999' } }))
  const gh = createDevhubGithub({ token: 't', fetchImpl: impl, now: () => now, sleep: noSleep, cache: createTtlCache({ now: () => now }) })
  await assert.rejects(gh.rest('/first'), (e) => e.kind === 'rate-limit')
  await assert.rejects(gh.rest('/second'), (e) => e.kind === 'rate-limit' && e.resetAt === reset * 1000)
  await assert.rejects(gh.graphql('query{x}'), (e) => e.kind === 'rate-limit')
  assert.equal(calls.length, 1, 'בזמן ההמתנה לא נשלחה אף בקשה')
  assert.equal(gh.rateLimit().blockedUntil, reset * 1000)
  now = reset * 1000 + 1
  assert.deepEqual(await gh.rest('/second'), { ok: 1 })
  assert.equal(calls.length, 2)
})

test('429 עם Retry-After (מגבלה משנית) → rate-limit עם זמן המתנה לפי הכותרת', async () => {
  const now = 1_000_000
  const { impl } = fakeFetch(() => ({ status: 429, body: { message: 'You have exceeded a secondary rate limit' }, headers: { 'retry-after': '30' } }))
  const gh = createDevhubGithub({ token: 't', fetchImpl: impl, now: () => now, sleep: noSleep })
  await assert.rejects(gh.rest('/x'), (e) => e.kind === 'rate-limit' && e.resetAt === now + 30_000)
})

test('403 של מגבלה משנית בלי כותרות → rate-limit עם המתנה של דקה', async () => {
  const now = 5_000
  const { impl } = fakeFetch(() => ({ status: 403, body: { message: 'You have exceeded a secondary rate limit. Please wait a few minutes' } }))
  const gh = createDevhubGithub({ token: 't', fetchImpl: impl, now: () => now, sleep: noSleep })
  await assert.rejects(gh.rest('/x'), (e) => e.kind === 'rate-limit' && e.resetAt === now + 60_000)
})

test('5xx: ניסיון חוזר אחד אחרי השהיה; הצלחה בניסיון השני', async () => {
  const sleeps = []
  const { impl, calls } = fakeFetch((_u, _i, n) => (n === 1 ? { status: 503, body: { message: 'unavailable' } } : { body: [1] }))
  const gh = createDevhubGithub({ token: 't', fetchImpl: impl, sleep: async (ms) => { sleeps.push(ms) } })
  assert.deepEqual(await gh.rest('/x'), [1])
  assert.equal(calls.length, 2)
  assert.equal(sleeps.length, 1)
  assert.ok(sleeps[0] > 0)
})

test('5xx פעמיים → unavailable; כישלון רשת/timeout פעמיים → unavailable עם status 0', async () => {
  const a = fakeFetch(() => ({ status: 502, body: {} }))
  const gh = createDevhubGithub({ token: 't', fetchImpl: a.impl, sleep: noSleep })
  await assert.rejects(gh.rest('/x'), (e) => e.kind === 'unavailable' && e.status === 502)
  assert.equal(a.calls.length, 2)

  const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })
  const b = fakeFetch(() => timeout)
  const gh2 = createDevhubGithub({ token: 't', fetchImpl: b.impl, sleep: noSleep })
  await assert.rejects(gh2.rest('/y'), (e) => e.kind === 'unavailable' && e.status === 0 && e.timeout === true)
  assert.equal(b.calls.length, 2)
})

test('4xx אחר אינו נשלח שוב; 401 → auth', async () => {
  const { impl, calls } = fakeFetch(() => ({ status: 401, body: { message: 'Bad credentials' } }))
  const gh = createDevhubGithub({ token: 't', fetchImpl: impl, sleep: noSleep })
  await assert.rejects(gh.rest('/x'), (e) => e.kind === 'auth')
  assert.equal(calls.length, 1)
})

test('rateLimit(): נקרא מכותרות כל תשובה', async () => {
  const { impl } = fakeFetch(() => ({ body: {}, headers: { 'x-ratelimit-remaining': '42', 'x-ratelimit-limit': '5000', 'x-ratelimit-reset': '1700000000' } }))
  const gh = createDevhubGithub({ token: 't', fetchImpl: impl, sleep: noSleep })
  await gh.rest('/x')
  assert.deepEqual(gh.rateLimit(), { remaining: 42, limit: 5000, resetAt: 1_700_000_000_000, blockedUntil: null })
})

test('describeGithubError: הודעה בעברית לכל סוג; זמן האיפוס בשעון ירושלים', () => {
  const rl = describeGithubError(githubErrorInfo(new DevhubGithubError('x', 403, { kind: 'rate-limit', resetAt: Date.UTC(2026, 10, 29, 10, 5) })))
  assert.match(rl.title, /מגבלת הבקשות/)
  assert.match(rl.description, /12:05/)
  assert.match(describeGithubError(githubErrorInfo(new DevhubGithubError('x', 503, { kind: 'unavailable' }))).title, /אינו זמין/)
  assert.match(describeGithubError(githubErrorInfo(new DevhubGithubError('x', 0, { kind: 'unavailable', timeout: true }))).description, /לא ענה בזמן/)
  assert.match(describeGithubError(githubErrorInfo(new DevhubGithubError('x', 401, { kind: 'auth' }))).description, /פנו|לפנות למנהל האתר/)
  assert.doesNotMatch(describeGithubError(githubErrorInfo(new DevhubGithubError('x', 401, { kind: 'auth' }))).description, /GITHUB_DEVHUB_TOKEN/)
  assert.match(describeGithubError(githubErrorInfo(new Error('boom'))).title, /נכשלה/)
  // רק שדות בטוחים עוברים ללקוח — לא ההודעה הגולמית
  assert.deepEqual(Object.keys(githubErrorInfo(new DevhubGithubError('secret path', 500, { kind: 'unavailable' }))).sort(), ['kind', 'resetAt', 'timeout'])
})


test('response body timeouts and malformed successful JSON retry instead of caching empty data', async () => {
  for (const failure of ['timeout', 'json', 'empty', 'null']) {
    let calls = 0
    const gh = createDevhubGithub({ token: 't', sleep: noSleep, fetchImpl: async () => ({
      status: 200, ok: true, headers: { get: () => null },
      text: async () => {
        calls += 1
        if (calls === 1) {
          if (failure === 'timeout') throw Object.assign(new Error('body timeout'), { name: 'TimeoutError' })
          return failure === 'empty' ? '' : failure === 'null' ? 'null' : '<html>upstream error</html>'
        }
        return JSON.stringify({ ok: true })
      },
    }) })
    assert.deepEqual(await gh.rest('/body'), { ok: true })
    assert.deepEqual(await gh.rest('/body'), { ok: true })
    assert.equal(calls, 2)
  }
})
