/**
 * תצוגת המתחזק (maintainerView.js). הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { bucketIssues, bucketPrs, dependenciesFor, fetchMaintainerView, maintainerDirectory, maintainerRepos, toSearchIssueRow } from './maintainerView.js'
import { createRepoAccess } from './visibility.js'
import { createFakeGithub, orgRepos } from './testing/fakeGithub.js'

const catalog = JSON.parse(readFileSync(new URL('../../data/developers/catalog.json', import.meta.url), 'utf8'))
const deps = JSON.parse(readFileSync(new URL('../../data/developers/dependencies.json', import.meta.url), 'utf8'))

test('maintainerDirectory / maintainerRepos: רק מהטבלה המשוערת בקטלוג, בלי רגישות לאותיות', () => {
  const repos = [
    { repo: 'a', maintainersUnconfirmed: ['Dev-A', 'dev-b'] },
    { repo: 'b', maintainersUnconfirmed: ['dev-a'] },
    { repo: 'c', maintainersUnconfirmed: [] },
  ]
  assert.deepEqual(maintainerDirectory(repos), [{ login: 'Dev-A', repos: ['a', 'b'] }, { login: 'dev-b', repos: ['a'] }])
  assert.deepEqual(maintainerRepos(repos, 'DEV-A'), ['a', 'b'])
  assert.deepEqual(maintainerRepos(repos, 'nobody'), [])
  // בקטלוג האמיתי: לכל מתחזק יש לפחות מאגר אחד
  assert.ok(maintainerDirectory(catalog.repos).every((m) => m.repos.length > 0))
})

test('dependenciesFor: יוצאות, נכנסות ופנימיות; קובץ התלויות — רק מאגרים ציבוריים מהקטלוג', () => {
  const list = [{ from: 'a', to: 'x' }, { from: 'y', to: 'b' }, { from: 'a', to: 'b' }, { from: 'q', to: 'r' }]
  const d = dependenciesFor(list, ['a', 'b'])
  assert.deepEqual(d.outgoing, [{ from: 'a', to: 'x' }])
  assert.deepEqual(d.incoming, [{ from: 'y', to: 'b' }])
  assert.deepEqual(d.internal, [{ from: 'a', to: 'b' }])
  const pub = new Set(catalog.repos.map((r) => r.repo))
  assert.ok(deps.dependencies.length > 0)
  for (const x of deps.dependencies) {
    assert.ok(pub.has(x.from) && pub.has(x.to), `${x.from}→${x.to}`)
    assert.ok(deps._meta.kinds[x.kind], x.kind)
  }
})

const NOW = Date.parse('2026-11-29T12:00:00Z')
const issueRow = (o) => ({ repo: 'otzaria', number: 1, labels: [], assignees: [], createdAt: '2026-11-28T00:00:00Z', status: null, waiting: null, ...o })

test('bucketIssues: חדש = 14 ימים ובלי assignee; ממתין להבהרה = Status/ממתין:מדווח/question; בלי כפילויות', () => {
  const rows = [
    issueRow({ number: 1 }),
    issueRow({ number: 2, assignees: ['x'] }),
    issueRow({ number: 3, createdAt: '2026-10-01T00:00:00Z' }),
    issueRow({ number: 4, status: 'ממתין למידע' }),
    issueRow({ number: 5, waiting: 'מדווח', createdAt: '2026-01-01T00:00:00Z' }),
    issueRow({ number: 6, labels: ['question'] }),
    issueRow({ number: 1 }),
  ]
  const b = bucketIssues(rows, { now: NOW })
  assert.deepEqual(b.newReports.map((r) => r.number), [1])
  assert.deepEqual(b.awaitingInfo.map((r) => r.number), [4, 5, 6])
})

const pr = (o) => ({ repo: 'otzaria', number: 1, automated: false, draft: false, waitingOn: 'maintainer', reviewRequested: [], reviewDecision: null, mergeable: 'MERGEABLE', ci: 'passing', ...o })

test('bucketPrs: סקירה (שלו / לא התבקשה — משוער), תיקון של הכותב, בדיקות שנכשלו, מוכן למיזוג; בלי אוטומטיים', () => {
  const rows = [
    pr({ number: 1, reviewRequested: ['Me'] }),
    pr({ number: 2 }),
    pr({ number: 3, reviewRequested: ['other'] }),
    pr({ number: 4, waitingOn: 'author', reviewDecision: 'CHANGES_REQUESTED' }),
    pr({ number: 5, waitingOn: 'author', mergeable: 'CONFLICTING' }),
    pr({ number: 6, waitingOn: 'author', ci: 'failing' }),
    pr({ number: 7, waitingOn: 'author', ci: 'failing', draft: true }),
    pr({ number: 8, waitingOn: 'ready-to-merge' }),
    pr({ number: 9, waitingOn: 'ready-to-merge', automated: true }),
  ]
  const b = bucketPrs(rows, 'me')
  assert.deepEqual(b.awaitingReview.map((r) => [r.number, r.inferred]), [[1, false], [2, true]])
  assert.deepEqual(b.awaitingAuthor.map((r) => r.number), [4, 5])
  assert.deepEqual(b.failingChecks.map((r) => r.number), [6])
  assert.deepEqual(b.readyToMerge.map((r) => r.number), [8])
})

test('toSearchIssueRow: שדות הלוח (Status, תחום, ממתין) ועדיפות', () => {
  const row = toSearchIssueRow({
    id: 'I1', number: 9, title: 't', url: 'u', createdAt: 'c', updatedAt: 'd', author: { login: 'a' }, repository: { name: 'otzaria' },
    labels: { nodes: [{ name: 'bug' }] }, assignees: { nodes: [] }, comments: { totalCount: 2 },
    projectItems: { nodes: [{ id: 'P1', project: { number: 2, owner: { login: 'Otzaria' } }, status: { name: 'ממתין למידע' }, area: null, waiting: { name: 'מדווח' } }] },
    issueFieldValues: { nodes: [{ name: 'High', field: { name: 'Priority' } }] },
  }, { otzaria: 'ליבת התוכנה' })
  assert.equal(row.status, 'ממתין למידע')
  assert.equal(row.waiting, 'מדווח')
  assert.equal(row.priority, 'High')
  assert.equal(row.area, 'ליבת התוכנה')
  assert.equal(row.areaSource, 'repo')
  assert.equal(row.comments, 2)
})

test('fetchMaintainerView: רק מאגרים שהצופה רואה; מאגר שנכשל מדווח ולא מפיל; login לא תקין נדחה', async () => {
  const gh = createFakeGithub({
    rest: { '/orgs/Otzaria/repos': orgRepos({ otzaria: false, broken: false, Secret: true }) },
    graphql: (query, vars) => {
      if (vars.name === 'broken' || vars.recent?.includes('/broken ')) return new Error('502')
      if (query.includes('recent:search')) {
        return { recent: { issueCount: 1, nodes: [{ id: 'I1', number: 1, title: 't', repository: { name: 'otzaria' }, createdAt: '2026-11-28T00:00:00Z', labels: { nodes: [] }, assignees: { nodes: [] } }] }, question: { nodes: [] }, board: { nodes: [] } }
      }
      return { repository: { defaultBranchRef: { name: 'dev' }, pullRequests: { pageInfo: { hasNextPage: false }, nodes: [] } } }
    },
  })
  const access = createRepoAccess({ github: gh, org: 'Otzaria', login: null })
  const v = await fetchMaintainerView({ github: gh, access, org: 'Otzaria', login: 'Y-PLONI', repos: ['otzaria', 'broken', 'Secret'], now: NOW })
  assert.deepEqual(v.repos, ['otzaria', 'broken'])
  assert.deepEqual(v.failedRepos, ['broken'])
  assert.deepEqual(v.newReports.map((r) => r.number), [1])
  assert.ok(!gh.calls.some((c) => JSON.stringify(c.variables || {}).includes('Secret')), 'מאגר פרטי בלי הרשאה — בלי שאילתה')
  await assert.rejects(fetchMaintainerView({ github: gh, access, org: 'Otzaria', login: 'a b', repos: [] }), /invalid/)
})
