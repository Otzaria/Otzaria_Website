/**
 * שכבת הקריאה מ-GitHub (github.js): כותרות, מטמון של 60 שניות, איחוד בקשות מקבילות, כישלון שלא נשמר,
 * ו"קריאה בלבד" (mutation נדחה לפני הרשת). fetch מדומה — אין רשת. הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDevhubGithub, createTtlCache, DevhubGithubError, getDevhubGithub, repoFromApiUrl } from './github.js'
import { getDevhubGithubConfig, isDevhubGithubConfigured, DEFAULT_REVIEW_REPOS } from './flags.js'

function fakeFetch(handler) {
  const calls = []
  const impl = async (url, init = {}) => {
    calls.push({ url, init })
    const { status = 200, body = {} } = await handler(url, init, calls.length)
    return { status, ok: status >= 200 && status < 300, text: async () => JSON.stringify(body) }
  }
  return { impl, calls }
}

test('getDevhubGithubConfig: בלי טוקן — לא מוגדר; רשימת מאגרים מותאמת מסוננת', () => {
  assert.equal(isDevhubGithubConfigured({}), false)
  assert.equal(isDevhubGithubConfigured({ GITHUB_DEVHUB_TOKEN: '  ' }), false)
  assert.equal(isDevhubGithubConfigured({ GITHUB_DEVHUB_TOKEN: 'x' }), true)
  // טוקן הבוט אינו משמש את אזור המפתחים
  assert.equal(isDevhubGithubConfigured({ DICTA_LIBRARY_GITHUB_TOKEN: 'x', GITHUB_APP_ID: '1' }), false)
  assert.deepEqual(getDevhubGithubConfig({}).reviewRepos, [...DEFAULT_REVIEW_REPOS])
  assert.deepEqual(getDevhubGithubConfig({ DEVELOPER_HUB_REVIEW_REPOS: 'a, b ,../x,a' }).reviewRepos, ['a', 'b'])
  assert.equal(getDevhubGithubConfig({}).org, 'Otzaria')
})

test('rest: כותרות, טוקן ו-GET; תשובה נשמרת 60 שניות ואז מתרעננת', async () => {
  let now = 1_000
  const { impl, calls } = fakeFetch((url, _init, n) => ({ body: { n } }))
  const gh = createDevhubGithub({ token: 'tok', fetchImpl: impl, cache: createTtlCache({ now: () => now }) })
  assert.deepEqual(await gh.rest('/orgs/Otzaria/repos'), { n: 1 })
  assert.equal(calls[0].url, 'https://api.github.com/orgs/Otzaria/repos')
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tok')
  assert.equal(calls[0].init.method, undefined, 'GET')
  now += 59_000
  assert.deepEqual(await gh.rest('/orgs/Otzaria/repos'), { n: 1 })
  assert.equal(calls.length, 1)
  now += 2_000
  assert.deepEqual(await gh.rest('/orgs/Otzaria/repos'), { n: 2 })
})

test('בקשות מקבילות לאותו נתון יוצאות פעם אחת; כישלון לא נשמר', async () => {
  let fail = true
  // 422 ולא 5xx: על 5xx יש ניסיון חוזר (github.robustness.test.mjs), וכאן נבדק רק האיחוד והאי-שמירה
  const { impl, calls } = fakeFetch(() => (fail ? { status: 422, body: { message: 'bad' } } : { body: [1] }))
  const gh = createDevhubGithub({ token: 't', fetchImpl: impl })
  const [a, b] = await Promise.allSettled([gh.rest('/x'), gh.rest('/x')])
  assert.equal(calls.length, 1)
  assert.equal(a.status, 'rejected')
  assert.ok(a.reason instanceof DevhubGithubError)
  assert.equal(a.reason.status, 422)
  assert.equal(b.status, 'rejected')
  await new Promise((r) => setImmediate(r))
  fail = false
  assert.deepEqual(await gh.rest('/x'), [1])
  assert.equal(calls.length, 2)
})

test('restStatus: 404/403 אינם שגיאה; 500 כן', async () => {
  const { impl } = fakeFetch((url) => ({ status: url.endsWith('/a') ? 404 : url.endsWith('/b') ? 403 : 500, body: { message: 'm' } }))
  const gh = createDevhubGithub({ token: 't', fetchImpl: impl })
  assert.deepEqual(await gh.restStatus('/a'), { status: 404, data: null })
  assert.deepEqual(await gh.restStatus('/b'), { status: 403, data: null })
  await assert.rejects(gh.restStatus('/c'), DevhubGithubError)
})

test('graphql: POST לשאילתה; שגיאות GraphQL נזרקות; mutation נדחה בלי לצאת לרשת', async () => {
  const { impl, calls } = fakeFetch((url, init) => {
    const { query } = JSON.parse(init.body)
    return query.includes('bad') ? { body: { errors: [{ message: 'nope' }] } } : { body: { data: { ok: true } } }
  })
  const gh = createDevhubGithub({ token: 't', fetchImpl: impl })
  assert.deepEqual(await gh.graphql('query{ok}'), { ok: true })
  assert.equal(calls[0].init.method, 'POST')
  assert.equal(calls[0].url, 'https://api.github.com/graphql')
  await assert.rejects(gh.graphql('query{bad}'), /nope/)
  const before = calls.length
  assert.throws(() => gh.graphql('  mutation { closeIssue }'), /read-only/)
  assert.equal(calls.length, before)
})

test('כישלון רשת → DevhubGithubError עם status 0', async () => {
  const gh = createDevhubGithub({ token: 't', fetchImpl: async () => { throw new Error('ECONNRESET') } })
  await assert.rejects(gh.rest('/y'), (e) => e instanceof DevhubGithubError && e.status === 0)
})

test('createDevhubGithub בלי טוקן נכשל; getDevhubGithub מחזיר null כשלא מוגדר', () => {
  assert.throws(() => createDevhubGithub({ token: '' }), /missing/)
  assert.equal(getDevhubGithub({ token: null }), null)
  const a = getDevhubGithub({ token: 'same' })
  assert.equal(getDevhubGithub({ token: 'same' }), a, 'מופע משותף אחד (מטמון משותף)')
})

test('createTtlCache: תקרת גודל — הוותיק נזרק', () => {
  const c = createTtlCache({ max: 2 })
  c.wrap('a', () => 1); c.wrap('b', () => 2); c.wrap('c', () => 3)
  assert.equal(c.size, 2)
  let called = false
  c.wrap('a', () => { called = true; return 9 })
  assert.equal(called, true)
})

test('repoFromApiUrl', () => {
  assert.equal(repoFromApiUrl('https://api.github.com/repos/Otzaria/otzaria-library'), 'otzaria-library')
  assert.equal(repoFromApiUrl('nope'), null)
})
