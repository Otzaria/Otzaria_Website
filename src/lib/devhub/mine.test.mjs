/**
 * "שלי" (mine.js): השאילתות לפי החשבון המקושר, סינון מאגר פרטי לפי הרשאת החשבון, ודחיית login לא תקין.
 * הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fetchMyPrs, fetchMyTasks } from './mine.js'
import { createRepoAccess } from './visibility.js'
import { createFakeGithub, orgRepos } from './testing/fakeGithub.js'

const REPOS = orgRepos({ otzaria: false, secret: true, hidden: true })
const issue = (repo, number) => ({ repository_url: `https://api.github.com/repos/Otzaria/${repo}`, number, title: `i${number}`, html_url: `https://github.com/Otzaria/${repo}/issues/${number}`, labels: [], assignees: [{ login: 'dev-a' }] })
const prNode = (repo, number) => ({
  number, title: `pr ${number}`, url: `https://github.com/Otzaria/${repo}/pull/${number}`, isDraft: false, author: { login: 'dev-a', __typename: 'User' },
  baseRefName: 'main', headRefName: `f/${number}`, repository: { name: repo }, mergeable: 'MERGEABLE', reviewDecision: null,
  reviewRequests: { nodes: [] }, labels: { nodes: [] }, closingIssuesReferences: { nodes: [] }, latestReviews: { nodes: [] }, commits: { nodes: [] },
})

function setup() {
  return createFakeGithub({
    rest: {
      '/orgs/Otzaria/repos': REPOS,
      '/search/issues': { total_count: 3, items: [issue('otzaria', 1), issue('secret', 2), issue('hidden', 3)] },
    },
    status: { '/repos/Otzaria/secret/collaborators/dev-a/permission': { status: 200, data: { permission: 'write' } } },
    graphql: (_q, { q }) => ({ search: { issueCount: 2, nodes: q.includes('author:') ? [prNode('otzaria', 10), prNode('hidden', 11)] : [prNode('secret', 12), {}] } }),
  })
}

test('fetchMyTasks: assignee לפי החשבון המקושר; מאגר פרטי רק עם הרשאה', async () => {
  const gh = setup()
  const access = createRepoAccess({ github: gh, org: 'Otzaria', login: 'dev-a' })
  const { tasks } = await fetchMyTasks({ github: gh, access, org: 'Otzaria', login: 'dev-a' })
  assert.deepEqual(tasks.map((t) => `${t.repo}#${t.number}`), ['otzaria#1', 'secret#2'])
  const q = new URLSearchParams(gh.calls.find((c) => c.path?.startsWith('/search/issues')).path.split('?')[1]).get('q')
  assert.equal(q, 'org:Otzaria is:issue is:open archived:false assignee:dev-a')
})

test('fetchMyPrs: נפתחו על ידי / התבקשה סקירה; מסווגים ומסוננים; קריאה בלבד', async () => {
  const gh = setup()
  const access = createRepoAccess({ github: gh, org: 'Otzaria', login: 'dev-a' })
  const r = await fetchMyPrs({ github: gh, access, org: 'Otzaria', login: 'dev-a' })
  assert.deepEqual(r.authored.map((p) => `${p.repo}#${p.number}`), ['otzaria#10'])
  assert.deepEqual(r.reviewing.map((p) => `${p.repo}#${p.number}`), ['secret#12'])
  assert.ok(r.authored[0].waitingOn)
  assert.equal(r.truncated, true)
  const queries = gh.calls.filter((c) => c.kind === 'graphql').map((c) => c.variables.q).sort()
  assert.deepEqual(queries, ['org:Otzaria is:pr is:open archived:false author:dev-a', 'org:Otzaria is:pr is:open archived:false review-requested:dev-a'])
  assert.ok(gh.calls.every((c) => c.kind !== 'graphql' || !/mutation/i.test(c.query)))
})

test('login לא תקין נדחה לפני כל בקשה (לא נכנס לשאילתה)', async () => {
  const gh = setup()
  const access = createRepoAccess({ github: gh, org: 'Otzaria', login: null })
  await assert.rejects(fetchMyTasks({ github: gh, access, org: 'Otzaria', login: 'a b' }), /invalid/)
  await assert.rejects(fetchMyPrs({ github: gh, access, org: 'Otzaria', login: null }), /invalid/)
  assert.equal(gh.calls.length, 0)
})

test('fetchMyPrs filters nested closing issues for each viewer without mutating cached PRs', async () => {
  const shared = prNode('otzaria', 20)
  shared.closingIssuesReferences.nodes = [
    { number: 1, repository: { name: 'otzaria', owner: { login: 'Otzaria' } } },
    { number: 2, repository: { name: 'secret', owner: { login: 'Otzaria' } } },
    { number: 3, repository: { name: 'hidden', owner: { login: 'Otzaria' } } },
    { number: 4, repository: { name: 'otzaria', owner: { login: 'external-org' } } },
    { number: 5, repository: { name: 'otzaria' } },
  ]
  const hidden = prNode('hidden', 21)
  const gh = createFakeGithub({
    rest: { '/orgs/Otzaria/repos': REPOS },
    status: { '/repos/Otzaria/secret/collaborators/dev-a/permission': { status: 200, data: { permission: 'read' } } },
    graphql: () => ({ search: { issueCount: 2, nodes: [shared, hidden] } }),
  })
  const view = (login) => fetchMyPrs({ github: gh, access: createRepoAccess({ github: gh, org: 'Otzaria', login }), org: 'Otzaria', login })
  const inside = await view('dev-a')
  assert.deepEqual(inside.authored.map((p) => p.number), [20])
  assert.deepEqual(inside.authored[0].closes.map((r) => r.number), [1, 2])
  const outside = await view('dev-b')
  for (const key of ['authored', 'reviewing']) assert.deepEqual(outside[key][0].closes.map((r) => r.number), [1])
  assert.equal(shared.closingIssuesReferences.nodes.length, 5, 'shared cached data remains intact')
  assert.deepEqual((await view('dev-a')).authored[0].closes.map((r) => r.number), [1, 2])
})
