/**
 * תור "אולי כבר נפתר" (resolvedQueue.js). חמש הבדיקות הראשונות מועברות מסקר הארגון
 * (scripts/lib-evidence.test.mjs); הנוספות — הראיות מ-GraphQL והתור מול GitHub מדומה. הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classifyEvidence, evidenceRow, fetchResolvedQueue, latestRelease } from './resolvedQueue.js'
import { searchIssues } from './githubQueries.js'
import { createFakeGithub } from './testing/fakeGithub.js'

const pr = (o) => ({ state: 'MERGED', merged: true, closesIssue: false, inLatestRelease: 'no', ...o })

test('PR משוחרר שרק מזכיר את ה-issue לא הופך אותו ל"שוחרר" כשה-PR הסוגר לא מוזג', () => {
  const r = classifyEvidence([pr({ inLatestRelease: 'yes' }), pr({ state: 'OPEN', merged: false, closesIssue: true, inLatestRelease: null })])
  assert.equal(r.status, 'pr-open')
  assert.equal(r.basis, 'closing-pr')
})
test('"שוחרר" רק כשכל ה-PR הסוגרים שמוזגו נמצאים בגרסה', () => {
  const r = classifyEvidence([pr({ closesIssue: true, inLatestRelease: 'yes' }), pr({ closesIssue: true, inLatestRelease: 'no' })])
  assert.equal(r.status, 'merged-not-released')
  assert.equal(classifyEvidence([pr({ closesIssue: true, inLatestRelease: 'yes' })]).status, 'released')
})
test('בלי PR סוגר — משתמשים באזכורים ומסמנים כראיה חלשה', () => {
  const r = classifyEvidence([pr({ inLatestRelease: 'yes' }), pr({ inLatestRelease: 'no' })])
  assert.equal(r.basis, 'mention-only')
  assert.equal(r.status, 'merged-not-released')
})
test('תגובה של מישהו מחוץ לארגון אחרי המיזוג גוברת', () => {
  assert.equal(classifyEvidence([pr({ closesIssue: true, inLatestRelease: 'yes' })], 1).status, 'merged-but-outsider-commented-after')
})
test('אין PR בכלל', () => {
  assert.deepEqual(classifyEvidence([]), { status: 'no-merged-pr', basis: 'none' })
})

const gqlPr = (o) => ({ number: 7, state: 'MERGED', merged: true, mergedAt: '2026-11-10T00:00:00Z', url: 'https://github.com/Otzaria/otzaria/pull/7', repository: { name: 'otzaria', owner: { login: 'Otzaria' } }, mergeCommit: { oid: 'abc' }, ...o })

test('evidenceRow: PR סוגר + אזכור, תגובות אחרי המיזוג (בוטים וחברים לא נחשבים כשחזור)', async () => {
  const row = await evidenceRow({
    number: 1, title: 't', url: 'https://github.com/Otzaria/otzaria/issues/1', updatedAt: '2026-11-20',
    closedByPullRequestsReferences: { nodes: [gqlPr({})] },
    timelineItems: { nodes: [{ willCloseTarget: false, source: gqlPr({ number: 8, merged: false, state: 'OPEN', mergeCommit: null }) }, { willCloseTarget: true, source: gqlPr({}) }] },
    comments: { nodes: [
      { author: { login: 'otzaria-bot' }, authorAssociation: 'NONE', createdAt: '2026-11-11T00:00:00Z' },
      { author: { login: 'maint' }, authorAssociation: 'MEMBER', createdAt: '2026-11-12T00:00:00Z' },
      { author: { login: 'early' }, authorAssociation: 'NONE', createdAt: '2026-11-01T00:00:00Z' },
    ] },
  }, { repo: 'otzaria', inReleaseOf: async (oid) => (oid === 'abc' ? 'yes' : null) })
  assert.equal(row.status, 'released')
  assert.equal(row.basis, 'closing-pr')
  assert.equal(row.outsiderCommentsAfterMerge, 0)
  assert.equal(row.memberCommentsAfterMerge, 1)
  assert.deepEqual(row.prs.map((p) => [p.key, p.closesIssue, p.inLatestRelease]), [['otzaria#7', true, 'yes'], ['otzaria#8', false, null]])
  assert.match(row.suggestion, /לאמת/)
})

test('latestRelease: מדלג על טיוטה ו-pre-release', async () => {
  const gh = createFakeGithub({ rest: { '/repos/Otzaria/otzaria/releases': [
    { tag_name: 'v2-draft', draft: true }, { tag_name: 'v2-rc', prerelease: true }, { tag_name: 'v1', html_url: 'u', published_at: 'p' },
  ] } })
  assert.deepEqual(await latestRelease(gh, 'Otzaria', 'otzaria'), { tag: 'v1', url: 'u', publishedAt: 'p' })
})

test('fetchResolvedQueue: linked:pr בחיפוש, השוואה לגרסה (behind = בגרסה), קריאה בלבד', async () => {
  const gh = createFakeGithub({
    rest: {
      '/search/issues': { total_count: 1, items: [{ repository_url: 'https://api.github.com/repos/Otzaria/otzaria', number: 1, title: 't', html_url: 'u', labels: [], assignees: [] }] },
      '/repos/Otzaria/otzaria/releases': [{ tag_name: 'v1.0', draft: false, prerelease: false }],
      '/repos/Otzaria/otzaria/compare/v1.0...abc': { status: 'behind' },
    },
    graphql: () => ({ repository: { i1: { number: 1, title: 't', url: 'u', closedByPullRequestsReferences: { nodes: [gqlPr({})] }, timelineItems: { nodes: [] }, comments: { nodes: [] } } } }),
  })
  const q = await fetchResolvedQueue({ github: gh, access: { canSee: async () => true }, org: 'Otzaria', repo: 'otzaria', searchIssues })
  assert.deepEqual(q.rows.map((r) => [r.number, r.status]), [[1, 'released']])
  assert.equal(q.release.tag, 'v1.0')
  const search = gh.calls.find((c) => c.path?.startsWith('/search/issues'))
  assert.equal(new URLSearchParams(search.path.split('?')[1]).get('q'), 'repo:Otzaria/otzaria is:issue is:open linked:pr')
  assert.ok(gh.calls.every((c) => c.kind !== 'graphql' || !/mutation/i.test(c.query)))
})


test('a released closing PR does not hide another closing PR that is still open', () => {
  assert.equal(classifyEvidence([
    pr({ closesIssue: true, inLatestRelease: 'yes' }),
    pr({ closesIssue: true, state: 'OPEN', merged: false, inLatestRelease: null }),
  ]).status, 'pr-open')
})

test('an unrelated later mention cannot hide a reproduction after the closing PR merged', async () => {
  const row = await evidenceRow({
    number: 1,
    closedByPullRequestsReferences: { nodes: [gqlPr({})] },
    timelineItems: { nodes: [{ source: gqlPr({ number: 8, mergedAt: '2026-11-20T00:00:00Z' }), willCloseTarget: false }] },
    comments: { nodes: [{ author: { login: 'reporter' }, authorAssociation: 'NONE', createdAt: '2026-11-15T00:00:00Z' }] },
  }, { repo: 'otzaria', inReleaseOf: async () => 'yes' })
  assert.equal(row.status, 'merged-but-outsider-commented-after')
})

test('bounded evidence connections cannot prove a released resolution', async () => {
  for (const incomplete of [
    { closedByPullRequestsReferences: { pageInfo: { hasNextPage: true }, nodes: [gqlPr({})] } },
    { timelineItems: { pageInfo: { hasPreviousPage: true }, nodes: [] } },
    { comments: { pageInfo: { hasPreviousPage: true }, nodes: [{ createdAt: '2026-11-20T00:00:00Z', authorAssociation: 'MEMBER' }] } },
  ]) {
    const row = await evidenceRow({ number: 1, closedByPullRequestsReferences: { nodes: [gqlPr({})] }, ...incomplete },
      { repo: 'otzaria', inReleaseOf: async () => 'yes' })
    assert.equal(row.status, 'merged-release-unknown')
    assert.equal(row.evidenceIncomplete, true)
  }
})

test('resolved evidence filters linked private and external PRs per viewer without mutating cached data', async () => {
  const publicPr = gqlPr({})
  const privatePr = gqlPr({ number: 99, repository: { name: 'secret', owner: { login: 'Otzaria' } }, url: 'https://github.com/Otzaria/secret/pull/99' })
  const externalPr = gqlPr({ number: 88, repository: { name: 'otzaria', owner: { login: 'someone' } }, url: 'https://github.com/someone/otzaria/pull/88' })
  const issue = { number: 1, closedByPullRequestsReferences: { nodes: [publicPr, privatePr, externalPr] },
    timelineItems: { nodes: [{ source: privatePr }, { source: externalPr }] }, comments: { nodes: [] } }
  const gh = createFakeGithub({ rest: {
    '/repos/Otzaria/otzaria/releases': [{ tag_name: 'v1' }],
    '/repos/Otzaria/otzaria/compare/v1...abc': { status: 'behind' },
  }, graphql: () => ({ repository: { i1: issue } }) })
  const load = (canSee) => fetchResolvedQueue({ github: gh, access: { canSee }, org: 'Otzaria', repo: 'otzaria',
    searchIssues: async () => ({ rows: [{ number: 1 }], truncated: false }) })
  const restricted = await load(async (repo) => repo === 'otzaria')
  assert.deepEqual(restricted.rows[0].prs.map((p) => p.number), [7])
  assert.doesNotMatch(JSON.stringify(restricted), /secret|someone|pull\/99|pull\/88/)
  assert.equal(restricted.rows[0].status, 'merged-release-unknown')
  const authorized = await load(async () => true)
  assert.deepEqual(authorized.rows[0].prs.map((p) => p.number), [7, 99])
  assert.equal(issue.closedByPullRequestsReferences.nodes.length, 3)
  assert.equal(issue.timelineItems.nodes.length, 2)
})

test('fetchResolvedQueue: השוואות ו-batches של GraphQL רצים במקביל (מוגבל), והסדר נשמר', async () => {
  const N = 60
  const live = { rest: 0, gql: 0 }
  const max = { rest: 0, gql: 0 }
  const tick = (k) => { live[k] += 1; max[k] = Math.max(max[k], live[k]) }
  const wait = () => new Promise((r) => setTimeout(r, 15))
  const github = {
    async rest(path) {
      if (path.includes('/releases')) return [{ tag_name: 'v1.0', draft: false, prerelease: false }]
      tick('rest'); await wait(); live.rest -= 1
      return { status: Number(path.split('...c')[1]) % 2 ? 'behind' : 'ahead' }
    },
    async graphql(query) {
      tick('gql'); await wait(); live.gql -= 1
      const repository = {}
      for (const [, n] of query.matchAll(/i(\d+):issue/g)) {
        repository[`i${n}`] = { number: Number(n), title: 't', url: 'u', closedByPullRequestsReferences: { nodes: [gqlPr({ number: 1000 + Number(n), mergeCommit: { oid: `c${n}` } })] }, timelineItems: { nodes: [] }, comments: { nodes: [] } }
      }
      return { repository }
    },
  }
  const searchIssues = async () => ({ rows: Array.from({ length: N }, (_, i) => ({ number: i + 1 })), truncated: false })
  const q = await fetchResolvedQueue({ github, access: { canSee: async () => true }, org: 'Otzaria', repo: 'otzaria', searchIssues })
  assert.deepEqual(q.rows.map((r) => r.number), Array.from({ length: N }, (_, i) => i + 1))
  assert.ok(max.rest > 1, `compare calls ran one at a time (max in flight ${max.rest})`)
  assert.ok(max.rest <= 8, `too many compare calls at once (${max.rest})`)
  assert.ok(max.gql > 1, `GraphQL batches ran one at a time (max in flight ${max.gql})`)
  // עד 40 השוואות: הראשונות לפי הסדר נבדקו, השאר "unknown"
  assert.equal(q.rows[0].status, 'released')
  assert.equal(q.rows[1].status, 'merged-not-released')
  assert.equal(q.comparesCapped, true)
  assert.equal(q.rows[N - 1].prs[0].inLatestRelease, 'unknown')
})

test('organization resolved queue verifies non-pilot repos and never requests hidden or archived repo evidence', async () => {
  const { fetchOrganizationResolvedQueue } = await import('./resolvedQueue.js')
  const gh = createFakeGithub({
    rest: { '/orgs/Otzaria/repos': [{ name: 'extra', private: false }, { name: 'secret', private: true }, { name: 'old', private: false, archived: true }], '/repos/Otzaria/extra/releases': [] },
    graphql: () => ({ repository: { i9: { number: 9, title: 't', url: 'u', closedByPullRequestsReferences: { nodes: [] }, timelineItems: { nodes: [] }, comments: { nodes: [] } } } }),
  })
  const queue = await fetchOrganizationResolvedQueue({ github: gh, access: { canSee: async (r) => r !== 'secret' }, org: 'Otzaria',
    searchIssues: async () => ({ rows: [{ repo: 'extra', number: 9 }, { repo: 'secret', number: 2 }, { repo: 'old', number: 3 }], truncated: false }) })
  assert.deepEqual(queue.rows.map((r) => r.repo), ['extra'])
  assert.deepEqual(Object.keys(queue.releases), ['extra'])
  assert.equal(gh.calls.filter((c) => c.kind === 'graphql').length, 1)
})

test('organization resolved queue shares one comparison budget across all repositories', async () => {
  const { fetchOrganizationResolvedQueue } = await import('./resolvedQueue.js')
  const repos = ['alpha', 'beta', 'gamma']
  let compares = 0
  const github = {
    async rest(path) {
      if (path.startsWith('/orgs/')) return repos.map((name) => ({ name, private: false }))
      if (path.includes('/releases')) return [{ tag_name: 'v1' }]
      compares += 1
      return { status: 'behind' }
    },
    async graphql(query, { name }) {
      const repository = {}
      for (const [, number] of query.matchAll(/i(\d+):issue/g)) {
        const pr = gqlPr({ number: Number(number), repository: { name, owner: { login: 'Otzaria' } }, mergeCommit: { oid: `c${number}` } })
        repository[`i${number}`] = { number: Number(number), closedByPullRequestsReferences: { nodes: [pr] } }
      }
      return { repository }
    },
  }
  const rows = repos.flatMap((repo) => Array.from({ length: 25 }, (_, i) => ({ repo, number: i + 1 })))
  const queue = await fetchOrganizationResolvedQueue({ github, access: { canSee: async () => true }, org: 'Otzaria',
    searchIssues: async () => ({ rows, truncated: false }) })
  assert.equal(compares, 40)
  assert.equal(queue.rows.length, rows.length)
  assert.equal(queue.rows.filter((row) => row.status === 'released').length, 40)
  assert.equal(queue.comparesCapped, true)
})
