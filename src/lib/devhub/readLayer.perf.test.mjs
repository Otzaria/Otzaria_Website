/**
 * שכבת הקריאה של אזור המפתחים — ביצועים ונכונות מטמון (מפרט §44): מקביליות מוגבלת בבדיקות הרשאה, חלון קצר לביטול הרשאה,
 * ביטול מטמון אחרי כתיבה, חיפוש בעמודים מקבילים בלי להציג תוצאה חלקית כשלמה (incomplete_results / תקרת 1,000), אוסף מטא-דאטה
 * מקבילי, ובדיקות הרשאה מקבילות בתורים. הרצה: node --test src/lib/devhub/readLayer.perf.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDevhubGithub, createTtlCache } from './github.js'
import * as visibility from './visibility.js'
import { fetchReviewQueue, searchIssues } from './githubQueries.js'
import { fetchIssueMeta } from './issueMeta.js'
import { fetchMaintainerView } from './maintainerView.js'
import { createFakeGithub } from './testing/fakeGithub.js'

const delay = (ms) => new Promise((r) => setTimeout(r, ms))
const tracker = () => {
  let now = 0
  let peak = 0
  return { enter() { now += 1; peak = Math.max(peak, now) }, leave() { now -= 1 }, peak: () => peak }
}

test('בדיקות הרשאה למאגרים פרטיים: מקביליות מוגבלת (לא 40 בקשות בבת אחת)', async () => {
  const t = tracker()
  const repos = Array.from({ length: 40 }, (_, i) => ({ name: `p${i}`, private: true, archived: false }))
  const github = {
    rest: async () => repos,
    restStatus: async () => { t.enter(); await delay(5); t.leave(); return { status: 200, data: { permission: 'write' } } },
  }
  const access = visibility.createRepoAccess({ github, org: 'Otzaria', login: 'dev-a' })
  const seen = await Promise.all(repos.map((r) => access.canSee(r.name)))
  assert.ok(seen.every(Boolean))
  assert.ok(t.peak() <= 8 && t.peak() >= 2, `peak ${t.peak()} (לפני התיקון: 40)`)
})

test('ביטול הרשאה למאגר פרטי חל תוך PERMISSION_TTL_MS ולא רק אחרי דקה', async () => {
  assert.ok(visibility.PERMISSION_TTL_MS <= 20_000, `PERMISSION_TTL_MS=${visibility.PERMISSION_TTL_MS}`)
  let clock = 1_000_000
  let level = 'write'
  const impl = async (url) => {
    const u = new URL(url)
    let body
    let status = 200
    if (u.pathname === '/orgs/Otzaria/repos') body = [{ name: 'Secret', private: true }]
    else if (u.pathname.endsWith('/permission')) { if (level === 'none') { status = 404; body = { message: 'Not Found' } } else body = { permission: level } }
    else { status = 404; body = { message: 'Not Found' } }
    return { status, ok: status === 200, headers: { get: () => null }, text: async () => JSON.stringify(body) }
  }
  const github = createDevhubGithub({ token: 't', fetchImpl: impl, cache: createTtlCache({ now: () => clock }), now: () => clock })
  const check = () => visibility.createRepoAccess({ github, org: 'Otzaria', login: 'dev-a' }).canSee('Secret')
  assert.equal(await check(), true)
  level = 'none' // ההרשאה בוטלה ב-GitHub
  clock += 5_000
  assert.equal(await check(), true, 'בתוך החלון הקצר המטמון עדיין תקף (חוסך בקשות)')
  clock += 20_000 // 25 שניות אחרי הבדיקה הראשונה — פחות מ-60 (ה-TTL הכללי)
  assert.equal(await check(), false, 'לפני התיקון: עדיין true עד 60 שניות')
})

test('invalidate(): אחרי כתיבה המטמון מתרוקן, וקריאה חוזרת פונה ל-GitHub', async () => {
  let n = 0
  const impl = async () => ({ status: 200, ok: true, headers: { get: () => null }, text: async () => JSON.stringify({ n: (n += 1) }) })
  const github = createDevhubGithub({ token: 't', fetchImpl: impl, cache: createTtlCache() })
  assert.deepEqual(await github.rest('/x'), { n: 1 })
  assert.deepEqual(await github.rest('/x'), { n: 1 }, 'מהמטמון')
  assert.equal(typeof github.invalidate, 'function')
  github.invalidate()
  assert.deepEqual(await github.rest('/x'), { n: 2 })
})

test('חיפוש: incomplete_results של GitHub מסמן truncated (לא מציגים תוצאה חלקית כשלמה)', async () => {
  const gh = createFakeGithub({ rest: { '/search/issues': () => ({ total_count: 2, incomplete_results: true, items: [{ number: 1, repository_url: 'https://api.github.com/repos/Otzaria/a' }, { number: 2, repository_url: 'https://api.github.com/repos/Otzaria/a' }] }) } })
  const r = await searchIssues(gh, 'org:Otzaria is:issue')
  assert.equal(r.rows.length, 2)
  assert.equal(r.truncated, true, 'לפני התיקון: false')
})

test('חיפוש מעל 1,000 תוצאות: truncated, ועמודי ההמשך נטענים במקביל', async () => {
  const t = tracker()
  const item = (n) => ({ number: n, repository_url: 'https://api.github.com/repos/Otzaria/a' })
  const gh = createFakeGithub({
    rest: {
      '/search/issues': async (path) => {
        const page = Number(new URL(`https://x${path}`).searchParams.get('page'))
        t.enter(); await delay(10); t.leave()
        return { total_count: 1500, incomplete_results: false, items: Array.from({ length: 100 }, (_, i) => item(page * 1000 + i)) }
      },
    },
  })
  const r = await searchIssues(gh, 'org:Otzaria is:issue', { maxPages: 3 })
  assert.equal(r.rows.length, 300)
  assert.equal(r.truncated, true)
  assert.ok(t.peak() >= 2, `peak ${t.peak()} — עמודים 2-3 אמורים לרוץ יחד (לפני התיקון: 1)`)
  assert.deepEqual(gh.calls.map((c) => Number(new URL(`https://x${c.path}`).searchParams.get('page'))).sort(), [1, 2, 3])
})

test('חיפוש עם תוצאה קטנה: בקשה אחת בלבד, ושלם', async () => {
  const gh = createFakeGithub({ rest: { '/search/issues': () => ({ total_count: 2, incomplete_results: false, items: [{ number: 1, repository_url: 'https://api.github.com/repos/Otzaria/a' }, { number: 2, repository_url: 'https://api.github.com/repos/Otzaria/a' }] }) } })
  const r = await searchIssues(gh, 'q')
  assert.equal(gh.calls.length, 1)
  assert.equal(r.truncated, false)
})

test('העשרת מטא-דאטה: אצוות של 50 רצות במקביל (לפני התיקון — ברצף)', async () => {
  const t = tracker()
  const github = {
    graphql: async (_q, { ids }) => { t.enter(); await delay(10); t.leave(); return { nodes: ids.map((id) => ({ id, updatedAt: 'x', projectItems: { nodes: [] }, issueFieldValues: { nodes: [] } })) } },
  }
  const ids = Array.from({ length: 160 }, (_, i) => `I_${i}`)
  const meta = await fetchIssueMeta(github, ids)
  assert.equal(meta.size, 160)
  assert.ok(t.peak() >= 2, `peak ${t.peak()}`)
})

test('תור הסקירה ותצוגת המתחזק: בדיקות ההרשאה למאגרים מקבילות (לא await ברצף לכל מאגר)', async () => {
  const t = tracker()
  const access = { canSee: async () => { t.enter(); await delay(10); t.leave(); return true }, filter: async (x) => x }
  const github = { rest: async () => ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => ({ name, private: false, archived: false })), graphql: async () => ({ repository: { defaultBranchRef: { name: 'dev' }, pullRequests: { pageInfo: { hasNextPage: false }, nodes: [] } }, recent: { nodes: [], issueCount: 0 }, question: { nodes: [], issueCount: 0 }, board: { nodes: [], issueCount: 0 } }) }
  await fetchReviewQueue({ github, access, org: 'Otzaria', repos: ['a', 'b', 'c', 'd', 'e', 'f'] })
  assert.ok(t.peak() >= 3, `תור סקירה: peak ${t.peak()}`)
  const t2 = tracker()
  const access2 = { canSee: async () => { t2.enter(); await delay(10); t2.leave(); return true }, filter: async (x) => x }
  await fetchMaintainerView({ github, access: access2, org: 'Otzaria', login: 'dev-a', repos: ['a', 'b', 'c', 'd', 'e', 'f'] })
  assert.ok(t2.peak() >= 3, `תצוגת מתחזק: peak ${t2.peak()}`)
})
