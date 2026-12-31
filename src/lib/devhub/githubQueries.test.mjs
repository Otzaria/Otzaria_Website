/**
 * השאילתות מול GitHub (githubQueries.js) עם לקוח מדומה: משימות פתוחות ותור הסקירה, כולל סינון מאגרים
 * פרטיים. הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fetchOpenTasks, fetchReviewQueue, searchIssues } from './githubQueries.js'
import { createRepoAccess } from './visibility.js'
import { createFakeGithub, orgRepos } from './testing/fakeGithub.js'

const REPOS = orgRepos({ otzaria: false, 'otzaria-library': false, secret: true })
const issue = (repo, number, o = {}) => ({
  repository_url: `https://api.github.com/repos/Otzaria/${repo}`, number, title: `issue ${number}`, html_url: `https://github.com/Otzaria/${repo}/issues/${number}`,
  user: { login: 'u' }, labels: [{ name: 'good first issue' }], assignees: [], comments: 2, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-20T00:00:00Z', ...o,
})

test('fetchOpenTasks: שאילתת החיפוש (שתי התוויות, בלי assignee, בלי ארכיון), בלי PR ובלי מאגר פרטי לצופה בלי חשבון', async () => {
  const gh = createFakeGithub({
    rest: {
      '/orgs/Otzaria/repos': REPOS,
      '/search/issues': { total_count: 3, items: [issue('otzaria', 1), issue('secret', 2), issue('otzaria', 3, { pull_request: {} })] },
    },
  })
  const access = createRepoAccess({ github: gh, org: 'Otzaria', login: null })
  const { tasks, truncated } = await fetchOpenTasks({ github: gh, access, org: 'Otzaria' })
  assert.deepEqual(tasks.map((t) => `${t.repo}#${t.number}`), ['otzaria#1'])
  assert.equal(truncated, true, 'total_count גדול ממה שהוחזר')
  const q = new URLSearchParams(gh.calls.find((c) => c.path.startsWith('/search/issues')).path.split('?')[1]).get('q')
  assert.equal(q, 'org:Otzaria is:issue is:open no:assignee archived:false label:"good first issue","help wanted"')
  assert.deepEqual(tasks[0].labels, ['good first issue'])
  assert.equal(tasks[0].url, 'https://github.com/Otzaria/otzaria/issues/1')
})

test('searchIssues: עמוד מלא (100) ממשיך לעמוד הבא, עד התקרה', async () => {
  const full = Array.from({ length: 100 }, (_, i) => issue('otzaria', i + 1))
  const gh = createFakeGithub({ rest: { '/search/issues': (p) => ({ total_count: 150, items: /[?&]page=1(&|$)/.test(p) ? full : [issue('otzaria', 999)] }) } })
  const { rows } = await searchIssues(gh, 'x')
  assert.equal(rows.length, 101)
})

const prNode = (number, o = {}) => ({
  number, title: `pr ${number}`, url: `https://github.com/Otzaria/otzaria/pull/${number}`, isDraft: false, createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-20T00:00:00Z',
  author: { login: 'dev', __typename: 'User' }, baseRefName: 'dev', headRefName: `fix/${number}`, repository: { name: 'otzaria', isPrivate: false },
  mergeable: 'MERGEABLE', reviewDecision: null, reviewRequests: { nodes: [] }, labels: { nodes: [] }, closingIssuesReferences: { nodes: [] },
  latestReviews: { nodes: [] }, commits: { nodes: [{ commit: { committedDate: '2026-11-20T00:00:00Z', statusCheckRollup: { contexts: { nodes: [{ __typename: 'CheckRun', name: 'Analyze', conclusion: 'SUCCESS', status: 'COMPLETED' }] } } } }] },
  ...o,
})

test('fetchReviewQueue: מסווג, מזהה PR מוערם, מדלג על מאגר פרטי לצופה בלי הרשאה, ומאגר שנכשל לא מפיל את התור', async () => {
  const gh = createFakeGithub({
    rest: { '/orgs/Otzaria/repos': REPOS },
    graphql: (_q, vars) => {
      if (vars.name === 'otzaria-library') return new Error('boom')
      return { repository: { defaultBranchRef: { name: 'dev' }, pullRequests: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [
        prNode(1), prNode(2, { baseRefName: 'fix/1', isDraft: true }),
      ] } } }
    },
  })
  const access = createRepoAccess({ github: gh, org: 'Otzaria', login: null })
  const q = await fetchReviewQueue({ github: gh, access, org: 'Otzaria', repos: ['otzaria', 'otzaria-library', 'secret'], now: Date.parse('2026-11-29T00:00:00Z') })
  assert.deepEqual(q.repos, ['otzaria', 'otzaria-library'])
  assert.deepEqual(q.failedRepos, ['otzaria-library'])
  assert.deepEqual(q.rows.map((r) => [r.number, r.waitingOn, r.stackedOn]), [[1, 'ready-to-merge', null], [2, 'author', 1]])
  assert.ok(!gh.calls.some((c) => c.kind === 'graphql' && c.variables.name === 'secret'))
  assert.ok(gh.calls.filter((c) => c.kind === 'graphql').every((c) => !/mutation/i.test(c.query)))
})


test('public PR closing references are filtered per viewer, including on a warmed shared result', async () => {
  const raw = prNode(8, { closingIssuesReferences: { nodes: [
    { number: 1, repository: { name: 'otzaria', owner: { login: 'Otzaria' } } },
    { number: 2, repository: { name: 'secret', owner: { login: 'Otzaria' } } },
    { number: 3, repository: { name: 'otzaria', owner: { login: 'other-org' } } },
    { number: 4, repository: { name: 'otzaria-library', owner: { login: 'Otzaria' } } },
  ] } })
  const gh = createFakeGithub({
    rest: { '/orgs/Otzaria/repos': REPOS },
    status: { '/repos/Otzaria/secret/collaborators/insider/permission': { status: 200, data: { permission: 'read' } } },
    graphql: () => ({ repository: { defaultBranchRef: { name: 'dev' }, pullRequests: { pageInfo: { hasNextPage: false }, nodes: [raw] } } }),
  })
  const view = async (login) => {
    const result = await fetchReviewQueue({ github: gh, access: createRepoAccess({ github: gh, org: 'Otzaria', login }), org: 'Otzaria', repos: ['otzaria'] })
    return result.rows[0].closes.map((c) => c.number)
  }
  assert.deepEqual(await view('insider'), [1, 2, 4])
  assert.deepEqual(await view(null), [1, 4])
  assert.deepEqual(await view('outsider'), [1, 4])
  assert.equal(raw.closingIssuesReferences.nodes.length, 4, 'shared raw response is not mutated')
})

test('organization-wide default reviews include unlisted repositories and forks, never archived or denied private/internal repos', async () => {
  const repos = [...orgRepos({ 'outside-pilot': false, 'allowed-private': true, 'denied-private': true }),
    { name: 'forked', private: false, fork: true }, { name: 'archived', private: false, archived: true },
    { name: 'internal', private: false, visibility: 'internal' }]
  const gh = createFakeGithub({
    rest: { '/orgs/Otzaria/repos': repos },
    status: { '/repos/Otzaria/allowed-private/collaborators/dev/permission': { status: 200, data: { permission: 'read' } } },
    graphql: () => ({ repository: { defaultBranchRef: { name: 'dev' }, pullRequests: { pageInfo: {}, nodes: [] } } }),
  })
  const access = createRepoAccess({ github: gh, org: 'Otzaria', login: 'dev' })
  const result = await fetchReviewQueue({ github: gh, access, org: 'Otzaria' })
  assert.deepEqual(result.repos, ['outside-pilot', 'allowed-private', 'forked'])
  assert.deepEqual(gh.calls.filter((c) => c.kind === 'graphql').map((c) => c.variables.name).sort(), result.repos.slice().sort())
})
