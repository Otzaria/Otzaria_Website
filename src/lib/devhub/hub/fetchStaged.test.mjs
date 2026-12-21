/**
 * ביצועי הטעינה של מרכז העבודה (מפרט §44): מקביליות מוגבלת אך גבוהה מספיק, בלי N+1 (PR עזר רק למאגרים שצריכים), שאילתות
 * מאוגדות, וטעינה מדורגת — עמוד ראשון קטן לכל מאגר ואז המשך עד השלמה — כשבכל שלב הרשימה מסומנת חלקית ואף פעם לא כשלמה.
 * הרצה: node --test src/lib/devhub/hub/fetchStaged.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FETCH_DEFAULTS, STAGE_DEFAULTS, fetchCiStates, fetchHubItems } from './fetch.js'
import { buildReasons } from './reasons.js'
import { attachLinkedPrState } from './workItems.js'
import { createFakeGithub } from '../testing/fakeGithub.js'
import { createFakeGraphql } from '../testing/fakeGraphql.js'
import { issueNode, prNode } from './testing/fixtures.js'

const NOW = Date.parse('2026-12-01T00:00:00Z')
const desc = (repo) => ({ repo, heName: '', area: '', private: false, archived: false, fork: false, active: true, maintainers: [] })
const issuesOf = (repo, n, over = () => ({})) => Array.from({ length: n }, (_, i) => issueNode({ id: `I_${repo}_${i}`, number: i + 1, repository: { name: repo }, ...over(i) }))
const prsOf = (repo, n) => Array.from({ length: n }, (_, i) => prNode({ id: `PR_${repo}_${i}`, number: i + 1, headRefName: `b${i}`, repository: { name: repo, isPrivate: false } }))
const linkTo = (repo, n) => ({ closedByPullRequestsReferences: { nodes: [{ id: `PR_${repo}_0`, number: n, state: 'OPEN', merged: false, isDraft: false, repository: { name: repo, owner: { login: 'Otzaria' } } }] } })

function server(store) {
  const fake = createFakeGraphql(store)
  const gh = createFakeGithub({ graphql: fake.handler })
  return { gh, fake }
}
const run = (s, repos, over = {}) => fetchHubItems({ github: s.gh, org: 'Otzaria', repos, descriptors: repos.map(desc), kind: 'issues', state: 'open', now: NOW, ...over })

test('N+1: שאילתת PR עזר (מצב CI של PR מקושר) רק למאגרים שיש בהם issue עם PR פתוח מקושר', async () => {
  const store = {}
  for (let i = 0; i < 6; i += 1) store[`r${i}`] = { issues: issuesOf(`r${i}`, 3), prs: [] }
  store.r2 = { issues: issuesOf('r2', 3, (i) => (i === 0 ? linkTo('r2', 1) : {})), prs: prsOf('r2', 1) }
  const s = server(store)
  const r = await run(s, Object.keys(store))
  assert.equal(r.items.length, 18)
  assert.deepEqual(s.fake.reposOf('prs'), ['r2'], 'לפני התיקון: 6 שאילתות PR, אחת לכל מאגר')
  assert.equal(r.items.find((i) => i.key === 'r2#1').linkedPrs[0].ci, 'passing')
})

test('מקביליות: ברירת המחדל גבוהה מ-4 (הצוואר של 9-17 שניות) ולעולם לא חורגת מהמוגדר', async () => {
  assert.ok(FETCH_DEFAULTS.concurrency >= 8, `ברירת מחדל ${FETCH_DEFAULTS.concurrency}`)
  const store = {}
  for (let i = 0; i < 40; i += 1) store[`r${i}`] = { issues: issuesOf(`r${i}`, 1), prs: [] }
  const s = server(store)
  await run(s, Object.keys(store))
  assert.ok(s.fake.maxInflight() <= FETCH_DEFAULTS.concurrency, `peak ${s.fake.maxInflight()}`)
  assert.ok(s.fake.maxInflight() >= 8, `peak ${s.fake.maxInflight()} — המקביליות לא מנוצלת`)
})

test('שלב ראשון: עמוד קטן לכל מאגר בשאילתה מאוגדת, continuation למאגרים עם עוד, והרשימה חלקית עם הסבר — לא "שלמה"', async () => {
  const store = { big: { issues: issuesOf('big', 250), prs: [] }, small: { issues: issuesOf('small', 5), prs: [] } }
  const s = server(store)
  const r = await run(s, ['big', 'small'], { stage: STAGE_DEFAULTS.first, concurrency: 1 })
  assert.equal(r.items.filter((i) => i.repo === 'big').length, 30)
  assert.equal(r.items.filter((i) => i.repo === 'small').length, 5)
  assert.deepEqual(r.continuation, [{ repo: 'big', cursor: '30', pages: 1 }])
  assert.equal(r.partial, true)
  assert.equal(r.incomplete, true)
  assert.ok(r.reasons.some((x) => x.code === 'loading-more' && x.affectsCompleteness && /ממאגר אחד/.test(x.he)))
  assert.equal(s.fake.queries.length, 1, 'שני מאגרים בבקשה אחת')
  assert.ok(s.fake.requests.every((q) => q.first === 30 && q.batched))
  assert.deepEqual(r.totals, { big: 250, small: 5 })
})

test('שאילתות מאוגדות: 20 מאגרים = 4 בקשות (לא 20), והתוצאה זהה לטעינה לא-מאוגדת', async () => {
  const store = {}
  for (let i = 0; i < 20; i += 1) store[`r${i}`] = { issues: issuesOf(`r${i}`, 3 + (i % 4)), prs: [] }
  const repos = Object.keys(store)
  const batched = server(store)
  const a = await run(batched, repos, { stage: { pages: 5, first: 100 }, concurrency: 4 })
  assert.equal(batched.fake.queries.length, 4, 'לפני התיקון: בקשה לכל מאגר')
  const plain = server(store)
  const b = await run(plain, repos)
  assert.equal(plain.fake.queries.length, 20)
  assert.deepEqual(a.items.map((i) => i.key).sort(), b.items.map((i) => i.key).sort())
  assert.equal(a.partial, false)
})

test('כישלון בבקשה מאוגדת (מאגר אחד נכשל) לא מפיל את שאר המאגרים בקבוצה: רק הכושל מסומן', async () => {
  const store = { a: { issues: issuesOf('a', 3), prs: [] }, bad: { issues: [], prs: [], fail: { status: 502 } }, c: { issues: issuesOf('c', 2), prs: [] } }
  const s = server(store)
  const r = await run(s, ['a', 'bad', 'c'], { stage: STAGE_DEFAULTS.first, concurrency: 1 })
  assert.deepEqual(r.repos.map((x) => [x.repo, x.ok]), [['a', true], ['bad', false], ['c', true]])
  assert.equal(r.items.length, 5)
  assert.ok(r.reasons.some((x) => x.code === 'repo-failed' && /bad/.test(x.he)))
})

test('מגבלת קצב בבקשה מאוגדת: כל הקבוצה נכשלת עם failKind (בלי ניסיון חוזר מיותר)', async () => {
  const limited = { kind: 'rate-limit', resetAt: Date.parse('2026-12-01T10:30:00Z') }
  const store = { a: { issues: [], prs: [], fail: limited }, b: { issues: issuesOf('b', 1), prs: [] } }
  const s = server(store)
  const r = await run(s, ['a', 'b'], { stage: STAGE_DEFAULTS.first, concurrency: 1 })
  assert.deepEqual(r.repos.map((x) => [x.ok, x.failKind]), [[false, 'rate-limit'], [false, 'rate-limit']])
  assert.equal(s.fake.queries.length, 1)
  assert.ok(r.reasons.some((x) => x.code === 'rate-limit'))
})

test('במצב מדורג אין שאילתות PR עזר בשלב הראשון: ciRepos מסמן אילו מאגרים (כולל הפניה בין-מאגרית), ו-fetchCiStates משלים ללא N+1', async () => {
  const store = {
    a: { issues: issuesOf('a', 3, (i) => (i === 0 ? linkTo('b', 1) : {})), prs: [] },
    b: { issues: issuesOf('b', 2), prs: prsOf('b', 2) },
    c: { issues: issuesOf('c', 2), prs: prsOf('c', 2) },
  }
  const s = server(store)
  const r = await run(s, ['a', 'b', 'c'], { stage: STAGE_DEFAULTS.first })
  assert.deepEqual(s.fake.reposOf('prs'), [], 'אין PR עזר בשלב הראשון')
  assert.deepEqual(r.ciRepos, ['b'], 'המאגר של ה-PR המקושר, לא של ה-issue')
  assert.equal(r.items.find((i) => i.key === 'a#1').linkedPrs[0].ci, 'unknown')
  const ci = await fetchCiStates({ github: s.gh, org: 'Otzaria', repos: r.ciRepos, descriptors: ['a', 'b', 'c'].map(desc) })
  assert.deepEqual(s.fake.reposOf('prs'), ['b'])
  assert.deepEqual(ci.prs.find((p) => p.key === 'b#1'), { key: 'b#1', ci: 'passing', draft: false })
  assert.equal(attachLinkedPrState(r.items, ci.prs).find((i) => i.key === 'a#1').linkedPrs[0].ci, 'passing')
  assert.equal(ci.degraded, false)
})

test('המשך (resume): ממשיך מהסמן, עד השלמה; איחוד כל השלבים = אותה רשימה כמו טעינה מלאה אחת', async () => {
  const store = { big: { issues: issuesOf('big', 450), prs: [] }, mid: { issues: issuesOf('mid', 120), prs: [] }, small: { issues: issuesOf('small', 5), prs: [] } }
  const repos = ['big', 'mid', 'small']
  const full = await run(server(store), repos)
  const s = server(store)
  let page = await run(s, repos, { stage: STAGE_DEFAULTS.first })
  const keys = page.items.map((i) => i.key)
  let guard = 0
  while (page.continuation && guard < 20) {
    guard += 1
    page = await run(s, repos, { resume: page.continuation, stage: STAGE_DEFAULTS.more, loaded: keys.length })
    keys.push(...page.items.map((i) => i.key))
  }
  assert.equal(page.continuation, null)
  assert.equal(page.partial, false, 'בסוף ההמשכים הרשימה שלמה')
  assert.deepEqual([...new Set(keys)].sort(), full.items.map((i) => i.key).sort())
  assert.equal(keys.length, full.items.length, 'בלי כפילויות בין השלבים')
})

test('המשך נטען רק למאגרים שב-resume (אף בקשה למאגר אחר), עם first מלא', async () => {
  const store = { big: { issues: issuesOf('big', 250), prs: [] }, other: { issues: issuesOf('other', 250), prs: [] } }
  const s = server(store)
  await run(s, ['big', 'other'], { resume: [{ repo: 'big', cursor: '30', pages: 1 }], stage: { pages: 1, first: 100 } })
  assert.deepEqual(s.fake.reposOf(), ['big'])
  assert.equal(s.fake.requests[0].cursor, '30')
  assert.equal(s.fake.requests[0].first, 100)
})

test('תקרת עמודים נספרת לאורך השלבים: מאגר שהגיע לתקרה מסומן truncated גם בהמשך', async () => {
  const store = { big: { issues: issuesOf('big', 450), prs: [] } }
  const s = server(store)
  const r = await run(s, ['big'], { resume: [{ repo: 'big', cursor: '200', pages: 2 }], maxPages: 3, stage: { pages: 5, first: 100 } })
  assert.equal(r.items.length, 100, 'עמוד אחד נוסף בלבד: 2 שכבר נטענו + 1 = תקרה של 3')
  assert.equal(r.continuation, null)
  assert.equal(r.repos[0].truncated, true)
  assert.equal(r.partial, true)
  assert.ok(r.reasons.some((x) => x.code === 'truncated'))
})

test('תקרת פריטים כוללת נספרת לפי מה שכבר נמסר בשלבים קודמים (loaded)', async () => {
  const store = { a: { issues: issuesOf('a', 30), prs: [] } }
  const r = await run(server(store), ['a'], { maxItems: 40, loaded: 25 })
  assert.equal(r.items.length, 15)
  assert.ok(r.reasons.some((x) => x.code === 'max-items'))
  assert.equal(r.continuation, null)
})

test('כישלון בשלב ההמשך: המאגר ok:false עם סוג הכשל, והשאר ממשיכים', async () => {
  const store = { a: { issues: issuesOf('a', 250), prs: [], fail: { status: 502, kind: 'unavailable' } }, b: { issues: issuesOf('b', 250), prs: [] } }
  const r = await run(server(store), ['a', 'b'], { resume: [{ repo: 'a', cursor: '30', pages: 1 }, { repo: 'b', cursor: '30', pages: 1 }], stage: { pages: 1, first: 100 } })
  const a = r.repos.find((x) => x.repo === 'a')
  assert.deepEqual([a.ok, a.failKind], [false, 'unavailable'])
  assert.equal(r.items.filter((i) => i.repo === 'b').length, 100)
  assert.deepEqual(r.continuation, [{ repo: 'b', cursor: '130', pages: 2 }])
})

test('buildReasons: אותן הודעות בשרת ובלקוח; more-failed מחליף loading-more', () => {
  const base = { repos: [{ repo: 'a', ok: true, count: 3, truncated: false }], maxPages: 15, maxItems: 8000 }
  assert.deepEqual(buildReasons(base), { reasons: [], partial: false })
  assert.equal(buildReasons({ ...base, pending: 2 }).reasons[0].code, 'loading-more')
  assert.match(buildReasons({ ...base, pending: 2 }).reasons[0].he, /מ-2 מאגרים/)
  const failed = buildReasons({ ...base, pending: 2, moreFailed: true })
  assert.deepEqual(failed.reasons.map((r) => r.code), ['more-failed'])
  assert.equal(failed.partial, true)
  assert.equal(buildReasons({ ...base, ciDegraded: true }).partial, false, 'CI לא ידוע לא משנה את השלמות')
})


test('batch failure fallback respects the request concurrency limit', async () => {
  let active = 0
  let peak = 0
  const repos = Array.from({ length: 20 }, (_, i) => `r${i}`)
  const github = { graphql: async (query) => {
    active += 1
    peak = Math.max(peak, active)
    await new Promise((resolve) => setTimeout(resolve, 2))
    active -= 1
    if (query.includes('r0:repository')) throw new Error('batch failed')
    return { repository: { issues: { nodes: [], totalCount: 0, pageInfo: { hasNextPage: false } } } }
  } }
  const result = await fetchHubItems({ github, org: 'Otzaria', repos, descriptors: repos.map(desc), kind: 'issues', stage: STAGE_DEFAULTS.first, concurrency: 2 })
  assert.equal(result.partial, false)
  assert.ok(peak <= 2, `fallback peak ${peak} exceeded limit 2`)
})
