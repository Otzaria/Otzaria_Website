/**
 * טעינה מדורגת בשרת (loader.js): השלב הראשון, שלב ההמשך (loadHubMore) ובדיקת ההרשאה מחדש בכל בקשה — לקוח שמבקש המשך
 * למאגר פרטי שאינו רשאי לראות לא מקבל פריטים ולא גורם לבקשה ל-GitHub, גם כשהמטמון המשותף כבר חם מצופה מורשה.
 * הרצה: node --test src/lib/devhub/hub/loaderProgressive.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadHubMore, loadHubScreen, sanitizeCiRepos, sanitizeContinuation } from './loader.js'
import { createDevhubGithub, createTtlCache } from '../github.js'
import { createRepoAccess } from '../visibility.js'
import { createFakeGraphql } from '../testing/fakeGraphql.js'
import { issueNode, prNode } from './testing/fixtures.js'

const NOW = Date.parse('2026-12-01T00:00:00Z')
const REPOS = [{ name: 'otzaria', private: false, archived: false }, { name: 'secret-plan', private: true, archived: false }, { name: 'old', private: false, archived: true }]
const CATALOG = [{ repo: 'otzaria', heName: 'אוצריא', area: '', kind: 'פעיל', maintainersUnconfirmed: [] }]
const issuesOf = (repo, n, over = () => ({})) => Array.from({ length: n }, (_, i) => issueNode({ id: `I_${repo}_${i}`, number: i + 1, repository: { name: repo }, ...over(i) }))
const linked = (repo) => ({ closedByPullRequestsReferences: { nodes: [{ id: `PR_${repo}_0`, number: 1, state: 'OPEN', merged: false, isDraft: false, repository: { name: repo, owner: { login: 'Otzaria' } } }] } })
const STORE = {
  otzaria: { issues: issuesOf('otzaria', 70, (i) => (i === 0 ? linked('otzaria') : {})), prs: [prNode({ id: 'PR_otzaria_0', number: 1, repository: { name: 'otzaria', isPrivate: false } })] },
  'secret-plan': { issues: issuesOf('secret-plan', 70), prs: [] },
  old: { issues: issuesOf('old', 5), prs: [] },
}

/** fetch מדומה ברמת ה-HTTP (כדי שהמטמון האמיתי של github.js יהיה מעורב) */
function server() {
  const fake = createFakeGraphql(STORE, { delayMs: 0 })
  const impl = async (url, init = {}) => {
    const u = new URL(url)
    let body
    let status = 200
    if (u.pathname === '/orgs/Otzaria/repos') body = REPOS
    else if (u.pathname.endsWith('/permission')) {
      if (u.pathname.includes('/insider/')) body = { permission: 'write' }
      else { status = 404; body = { message: 'Not Found' } }
    } else if (u.pathname === '/graphql') {
      const { query, variables } = JSON.parse(init.body)
      body = { data: await fake.handler(query, variables) }
    } else { status = 404; body = { message: 'Not Found' } }
    return { status, ok: status === 200, headers: { get: () => null }, text: async () => JSON.stringify(body) }
  }
  return { impl, fake }
}

const viewer = (github, login) => ({ github, access: createRepoAccess({ github, org: 'Otzaria', login }) })
const common = (v) => ({ github: v.github, access: v.access, org: 'Otzaria', catalogRepos: CATALOG, kind: 'issues', searchParams: '', now: NOW })

test('שלב ראשון מדורג: פריטים חלקיים, continuation, חלקי עם הסבר, ו-ciRepos (בלי שאילתת PR)', async () => {
  const s = server()
  const github = createDevhubGithub({ token: 't', fetchImpl: s.impl, cache: createTtlCache() })
  const r = await loadHubScreen({ ...common(viewer(github, null)), progressive: true })
  assert.equal(r.items.length, 30)
  assert.deepEqual(r.continuation, [{ repo: 'otzaria', cursor: '30', pages: 1 }])
  assert.equal(r.partial, true)
  assert.ok(r.reasons.some((x) => x.code === 'loading-more'))
  assert.deepEqual(r.ciRepos, ['otzaria'])
  assert.deepEqual(s.fake.reposOf('prs'), [])
  assert.ok(!JSON.stringify(r).includes('secret-plan'))
})

test('בלי progressive: טעינה מלאה כמו קודם (בלי continuation, עם מצב CI)', async () => {
  const s = server()
  const github = createDevhubGithub({ token: 't', fetchImpl: s.impl, cache: createTtlCache() })
  const r = await loadHubScreen(common(viewer(github, null)))
  assert.equal(r.items.length, 70)
  assert.equal(r.continuation, null)
  assert.equal(r.partial, false)
  assert.equal(r.items.find((i) => i.key === 'otzaria#1').linkedPrs[0].ci, 'passing')
})

test('loadHubMore: המשך + מצב CI במקביל, ושני השלבים מצטברים לרשימה שלמה', async () => {
  const s = server()
  const github = createDevhubGithub({ token: 't', fetchImpl: s.impl, cache: createTtlCache() })
  const v = viewer(github, null)
  const first = await loadHubScreen({ ...common(v), progressive: true })
  const more = await loadHubMore({ ...common(v), continuation: first.continuation, ciRepos: first.ciRepos, loaded: first.items.length })
  assert.equal(more.items.length, 40)
  assert.equal(more.continuation, null)
  assert.deepEqual(more.ci.prs, [{ key: 'otzaria#1', ci: 'passing', draft: false }])
  assert.deepEqual(more.ci.repos, ['otzaria'])
})

test('הרשאה מחדש בכל בקשת המשך: צופה בלי הרשאה לא מקבל מאגר פרטי, גם כשהמטמון המשותף חם מצופה מורשה', async () => {
  const s = server()
  const github = createDevhubGithub({ token: 't', fetchImpl: s.impl, cache: createTtlCache() })
  // הצופה המורשה מחמם את המטמון עם העמוד הראשון של המאגר הפרטי
  const insider = await loadHubScreen({ ...common(viewer(github, 'insider')), progressive: true })
  assert.ok(insider.items.some((i) => i.repo === 'secret-plan'))
  const more1 = await loadHubMore({ ...common(viewer(github, 'insider')), continuation: insider.continuation })
  assert.equal(more1.items.filter((i) => i.repo === 'secret-plan').length, 40)
  assert.equal(more1.continuation, null)

  // צופה בלי הרשאה מבקש המשך של אותו מאגר פרטי (למשל שם שנוחש/נשלח ידנית), וגם מצב CI שלו
  const before = s.fake.requests.length
  const outsider = await loadHubMore({ ...common(viewer(github, 'outsider')), continuation: [{ repo: 'secret-plan', cursor: '30', pages: 1 }, { repo: 'otzaria', cursor: '30', pages: 1 }], ciRepos: ['secret-plan'] })
  assert.deepEqual(outsider.items.map((i) => i.repo).filter((r) => r === 'secret-plan'), [])
  assert.deepEqual(outsider.repos.filter((r) => r.repo === 'secret-plan'), [{ repo: 'secret-plan', ok: false, count: 0, truncated: false, failKind: 'error' }])
  assert.equal(outsider.items.filter((i) => i.repo === 'otzaria').length, 40)
  assert.equal(outsider.ci, null)
  assert.ok(!s.fake.requests.slice(before).some((q) => q.repo === 'secret-plan'), 'אין בקשת GraphQL למאגר שהצופה לא רשאי לראות')
  assert.ok(!JSON.stringify(outsider).includes('I_secret-plan'))
})

test('מאגר ארכיוני / שלא קיים בהמשך: לא נקרא, ok:false (כמו מאגר שלא קיים); includeArchived מאפשר ארכיוני', async () => {
  const s = server()
  const github = createDevhubGithub({ token: 't', fetchImpl: s.impl, cache: createTtlCache() })
  const v = viewer(github, null)
  const r = await loadHubMore({ ...common(v), continuation: [{ repo: 'old', cursor: '1', pages: 1 }, { repo: 'nope', cursor: '1', pages: 1 }] })
  assert.deepEqual(r.repos.map((x) => [x.repo, x.ok]).sort(), [['nope', false], ['old', false]])
  assert.equal(s.fake.requests.length, 0)
  const withArchived = await loadHubMore({ ...common(v), searchParams: 'archived=1', continuation: [{ repo: 'old', cursor: '1', pages: 1 }] })
  assert.equal(withArchived.items.length, 4)
})

test('sanitizeContinuation / sanitizeCiRepos: קלט לא תקין נדחה (שם מאגר, סמן, עמודים, גודל)', () => {
  const ok = { repo: 'otzaria', cursor: 'Y3Vyc29yOnYyOpK5MjAyNi0xMS0yNVQxMDowMDowMCswMjowMM4AAbcd', pages: 1 }
  assert.deepEqual(sanitizeContinuation([ok]), [ok])
  for (const bad of [null, [], 'x', [{ ...ok, repo: '../x' }], [{ ...ok, repo: 5 }], [{ ...ok, cursor: 'a b' }], [{ ...ok, cursor: '' }], [{ ...ok, cursor: 'x'.repeat(301) }], [{ ...ok, pages: 0 }], [{ ...ok, pages: 1.5 }], [{ ...ok, pages: 101 }], [null], Array.from({ length: 101 }, () => ok)]) {
    assert.equal(sanitizeContinuation(bad), null, JSON.stringify(bad)?.slice(0, 60))
  }
  assert.deepEqual(sanitizeCiRepos(['a', 'b', 'a']), ['a', 'b'])
  assert.deepEqual(sanitizeCiRepos(undefined), [])
  for (const bad of ['x', [1], ['../x'], ['a b'], Array.from({ length: 101 }, (_, i) => `r${i}`)]) assert.equal(sanitizeCiRepos(bad), null)
})
