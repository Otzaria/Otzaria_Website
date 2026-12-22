/**
 * טעינת כל ה-issues וה-PR מ-GitHub לפי מאגר, עם עימוד מלא ודגל "חלקי" (fetch.js) — לעולם לא מציגים רשימה חלקית
 * כשלמה (תקרת 1,000 התוצאות של חיפוש GitHub). הרצה: node --test src/lib/devhub/hub/fetch.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fetchHubItems, graphqlStates } from './fetch.js'
import { createFakeGithub } from '../testing/fakeGithub.js'
import { issueNode, prNode } from './testing/fixtures.js'

const NOW = Date.parse('2026-12-01T00:00:00Z')
const descriptors = ['otzaria', 'otzaria-library', 'broken'].map((repo) => ({ repo, heName: '', area: '', private: false, archived: false, fork: false, active: true, maintainers: [] }))

const manyIssues = (repo, n, prefix = 'I') => Array.from({ length: n }, (_, i) => issueNode({ id: `${prefix}_${repo}_${i}`, number: i + 1, repository: { name: repo } }))
const manyPrs = (repo, n) => Array.from({ length: n }, (_, i) => prNode({ id: `PR_${repo}_${i}`, number: i + 1, headRefName: `b${i}`, repository: { name: repo, isPrivate: false } }))

/** שרת GraphQL מדומה: מחזיר עמודים של 100 לפי הסמן; store[repo] = { issues, prs, fail } */
function fakeServer(store, { totalCountOverride = {} } = {}) {
  const seen = []
  let inflight = 0
  let maxInflight = 0
  const gh = createFakeGithub({
    graphql: async (query, vars) => {
      seen.push({ query, vars })
      inflight += 1
      maxInflight = Math.max(maxInflight, inflight)
      await new Promise((r) => setTimeout(r, 2))
      inflight -= 1
      const repo = store[vars.name]
      if (!repo) return { repository: null }
      if (repo.fail) return Object.assign(new Error('boom'), repo.fail)
      const isIssues = query.includes('issues(first')
      const all = (isIssues ? repo.issues : repo.prs) || []
      const start = vars.cursor ? Number(vars.cursor) : 0
      const page = all.slice(start, start + 100)
      const conn = { totalCount: totalCountOverride[`${vars.name}:${isIssues}`] ?? all.length, pageInfo: { hasNextPage: start + 100 < all.length, endCursor: String(start + 100) }, nodes: page }
      return { repository: isIssues ? { issues: conn } : { pullRequests: conn } }
    },
  })
  return { gh, seen, maxInflight: () => maxInflight }
}
const run = (server, over = {}) => fetchHubItems({ github: server.gh, org: 'Otzaria', repos: ['otzaria', 'otzaria-library'], descriptors, kind: 'issues', state: 'open', now: NOW, ...over })

test('עימוד מלא: 250 issues ב-3 עמודים נטענים כולם, והרשימה אינה חלקית', async () => {
  const s = fakeServer({ otzaria: { issues: manyIssues('otzaria', 250) }, 'otzaria-library': { issues: manyIssues('otzaria-library', 3) } })
  const r = await run(s)
  assert.equal(r.items.length, 253)
  assert.equal(r.total, 253)
  assert.equal(r.partial, false)
  assert.equal(r.incomplete, false)
  assert.deepEqual(r.reasons.filter((x) => x.affectsCompleteness), [])
  assert.deepEqual(r.repos, [{ repo: 'otzaria', ok: true, count: 250, truncated: false }, { repo: 'otzaria-library', ok: true, count: 3, truncated: false }])
  assert.equal(r.fetchedAt, new Date(NOW).toISOString())
  assert.equal(s.seen.filter((c) => c.vars.name === 'otzaria' && c.query.includes('issues(first')).length, 3)
})

test('אין שימוש בחיפוש של GitHub (תקרת 1,000 תוצאות): רק GraphQL לפי מאגר', async () => {
  const s = fakeServer({ otzaria: { issues: manyIssues('otzaria', 5) }, 'otzaria-library': { issues: [] } })
  await run(s)
  assert.equal(s.gh.calls.filter((c) => c.kind === 'rest').length, 0)
  assert.ok(s.seen.every((c) => !/search\(/.test(c.query)))
})

test('מאגר עם יותר מ-1,000 פריטים נטען במלואו (לא נעצר ב-1,000)', async () => {
  const s = fakeServer({ otzaria: { issues: manyIssues('otzaria', 1250) }, 'otzaria-library': { issues: [] } })
  const r = await run(s, { maxPages: 30 })
  assert.equal(r.items.length, 1250)
  assert.equal(r.partial, false)
})

test('תקרת עמודים: מסומן truncated, חלקי, עם סיבה בעברית ושם המאגר — ולא מוצג כשלם', async () => {
  const s = fakeServer({ otzaria: { issues: manyIssues('otzaria', 450) }, 'otzaria-library': { issues: manyIssues('otzaria-library', 2) } })
  const r = await run(s, { maxPages: 2 })
  assert.equal(r.items.filter((i) => i.repo === 'otzaria').length, 200)
  assert.equal(r.partial, true)
  assert.equal(r.incomplete, true)
  assert.deepEqual(r.repos[0], { repo: 'otzaria', ok: true, count: 200, truncated: true })
  const reason = r.reasons.find((x) => x.code === 'truncated')
  assert.ok(reason && reason.affectsCompleteness)
  assert.match(reason.he, /otzaria/)
  assert.match(reason.he, /חלקית/)
})

test('מספר הפריטים שהתקבל קטן מ-totalCount גם בלי עמוד המשך — נחשב חלקי', async () => {
  const s = fakeServer({ otzaria: { issues: manyIssues('otzaria', 10) }, 'otzaria-library': { issues: [] } }, { totalCountOverride: { 'otzaria:true': 14 } })
  const r = await run(s)
  assert.equal(r.partial, true)
  assert.equal(r.repos[0].truncated, true)
})

test('כפילויות בין עמודים (פריט שזז בזמן העימוד) נספרות פעם אחת', async () => {
  const issues = manyIssues('otzaria', 150)
  issues[100] = issues[99]
  const s = fakeServer({ otzaria: { issues }, 'otzaria-library': { issues: [] } })
  const r = await run(s)
  assert.equal(r.items.length, 149)
  assert.equal(r.partial, true, 'פחות מ-totalCount אחרי הסרת כפילות — לא מצהירים על שלמות')
})

test('מאגר שנכשל: שאר המאגרים נטענים, הרשימה חלקית, וההסבר נקוב בשם המאגר', async () => {
  const s = fakeServer({ otzaria: { issues: manyIssues('otzaria', 2) }, 'otzaria-library': { issues: [], fail: { status: 502 } } })
  const r = await run(s)
  assert.equal(r.items.length, 2)
  assert.equal(r.partial, true)
  assert.deepEqual(r.repos.map((x) => [x.repo, x.ok]), [['otzaria', true], ['otzaria-library', false]])
  const reason = r.reasons.find((x) => x.code === 'repo-failed')
  assert.match(reason.he, /otzaria-library/)
})

test('מאגר שלא נמצא (repository: null) נחשב כשל, לא "אין פריטים"', async () => {
  const s = fakeServer({ otzaria: { issues: [] } })
  const r = await run(s)
  assert.equal(r.repos.find((x) => x.repo === 'otzaria-library').ok, false)
  assert.equal(r.partial, true)
})

test('מגבלת קצב של GitHub: חלקי, עם סיבה ייעודית בעברית', async () => {
  const limited = { kind: 'rate-limit', resetAt: Date.parse('2026-12-01T10:30:00Z') }
  const s = fakeServer({ otzaria: { issues: [], fail: limited }, 'otzaria-library': { issues: [], fail: limited } })
  const r = await run(s)
  assert.equal(r.partial, true)
  assert.equal(r.items.length, 0)
  const reason = r.reasons.find((x) => x.code === 'rate-limit')
  assert.match(reason.he, /מגבלת הבקשות/)
})

test('נטענים רק המאגרים שהועברו (הרשאה מראש) — אף בקשה למאגר אחר', async () => {
  const s = fakeServer({ otzaria: { issues: manyIssues('otzaria', 1) }, 'secret-plan': { issues: manyIssues('secret-plan', 1) } })
  await run(s, { repos: ['otzaria'] })
  assert.ok(s.seen.every((c) => c.vars.name === 'otzaria'))
  assert.ok(!JSON.stringify(s.gh.calls).includes('secret-plan'))
})

test('בחירת מצב: מיפוי ל-states של GraphQL', () => {
  assert.deepEqual(graphqlStates('issues', 'open'), ['OPEN'])
  assert.deepEqual(graphqlStates('issues', 'closed'), ['CLOSED'])
  assert.deepEqual(graphqlStates('issues', 'all'), ['OPEN', 'CLOSED'])
  assert.deepEqual(graphqlStates('prs', 'merged'), ['MERGED'])
  assert.deepEqual(graphqlStates('prs', 'closed'), ['CLOSED'])
  assert.deepEqual(graphqlStates('prs', 'all'), ['OPEN', 'MERGED', 'CLOSED'])
  assert.deepEqual(graphqlStates('prs', 'bogus'), ['OPEN'])
})

test('מסך PR: טוען PR עם סיווג, ללא שאילתת issues', async () => {
  const s = fakeServer({ otzaria: { prs: manyPrs('otzaria', 3) }, 'otzaria-library': { prs: [] } })
  const r = await run(s, { kind: 'prs' })
  assert.equal(r.items.length, 3)
  assert.ok(r.items.every((i) => i.kind === 'pr' && i.ci))
  assert.ok(s.seen.every((c) => c.query.includes('pullRequests(first')))
})

test('מסך issues: מצב הבדיקות של PR מקושר נלקח מ-PR הפתוחים; כשטעינת ה-PR נכשלת — "לא ידוע" והרשימה עדיין שלמה', async () => {
  const issue = issueNode({ id: 'I_1', number: 1, closedByPullRequestsReferences: { nodes: [{ id: 'PR_otzaria_0', number: 1, state: 'OPEN', merged: false, isDraft: false, repository: { name: 'otzaria', owner: { login: 'Otzaria' } } }] } })
  const ok = fakeServer({ otzaria: { issues: [issue], prs: manyPrs('otzaria', 1) }, 'otzaria-library': { issues: [], prs: [] } })
  const r1 = await run(ok)
  assert.equal(r1.items[0].linkedPrs[0].ci, 'passing')

  const noPr = fakeServer({ otzaria: { issues: [issue], prs: [], failPrs: true }, 'otzaria-library': { issues: [], prs: [] } })
  const orig = noPr.gh.graphql
  noPr.gh.graphql = async (q, v) => { if (q.includes('pullRequests(first')) throw new Error('pr outage'); return orig(q, v) }
  const r2 = await run(noPr)
  assert.equal(r2.items[0].linkedPrs[0].ci, 'unknown')
  assert.equal(r2.partial, false, 'רשימת ה-issues שלמה')
  const note = r2.reasons.find((x) => x.code === 'ci-unavailable')
  assert.ok(note && note.affectsCompleteness === false)
})

test('מקביליות מוגבלת', async () => {
  const store = {}
  for (let i = 0; i < 10; i += 1) store[`r${i}`] = { issues: manyIssues(`r${i}`, 1) }
  const s = fakeServer(store)
  await run(s, { repos: Object.keys(store), concurrency: 3 })
  assert.ok(s.maxInflight() <= 3, `max in flight ${s.maxInflight()}`)
})

test('תקרת פריטים כוללת: חלקי עם סיבה', async () => {
  const s = fakeServer({ otzaria: { issues: manyIssues('otzaria', 30) }, 'otzaria-library': { issues: manyIssues('otzaria-library', 30) } })
  const r = await run(s, { maxItems: 40 })
  assert.equal(r.items.length, 40)
  assert.equal(r.partial, true)
  assert.ok(r.reasons.some((x) => x.code === 'max-items'))
})

test('בלי מאגרים — תוצאה ריקה ושלמה, בלי בקשות', async () => {
  const s = fakeServer({})
  const r = await run(s, { repos: [] })
  assert.deepEqual([r.items, r.partial, r.total, s.seen.length], [[], false, 0, 0])
})
