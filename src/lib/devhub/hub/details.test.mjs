/**
 * פרטי פריט בטעינה עצלה (details.js) — §27: תוכן, תגובות, משימות משנה, תלויות, PR מקושרים והיסטוריה, רק לפי דרישה
 * ורק למאגר שהצופה רשאי לראות. הרצה: node --test src/lib/devhub/hub/details.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DETAILS_LIMITS, fetchItemDetails, isValidDetailsRequest } from './details.js'
import { createRepoAccess } from '../visibility.js'
import { createFakeGithub } from '../testing/fakeGithub.js'

const REPOS = [{ name: 'otzaria', private: false, archived: false }, { name: 'secret-plan', private: true, archived: false }]
const issue = (over = {}) => ({
  id: 'I_1', number: 7, title: 'באג', url: 'https://github.com/Otzaria/otzaria/issues/7', state: 'OPEN', stateReason: null, body: 'תיאור **מודגש** <script>alert(1)</script>',
  createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z', closedAt: null, author: { login: 'reporter' },
  comments: { totalCount: 2, nodes: [{ id: 'C1', createdAt: '2026-10-02T00:00:00Z', author: { login: 'dev-a' }, body: 'תגובה' }, { id: 'C2', createdAt: '2026-10-03T00:00:00Z', author: null, body: 'אנונימי' }] },
  subIssues: { totalCount: 1, nodes: [{ number: 8, title: 'משנה', state: 'OPEN', repository: { name: 'otzaria' } }] },
  blockedBy: { nodes: [{ number: 3, title: 'חוסם', state: 'OPEN', repository: { name: 'otzaria' } }, { number: 4, title: 'סודי', state: 'OPEN', repository: { name: 'secret-plan' } }] },
  closedByPullRequestsReferences: { nodes: [{ number: 55, title: 'תיקון', state: 'OPEN', merged: false, isDraft: false, repository: { name: 'otzaria' } }, { number: 56, title: 'סודי', state: 'OPEN', merged: false, isDraft: false, repository: { name: 'secret-plan' } }] },
  timelineItems: { nodes: [
    { __typename: 'LabeledEvent', createdAt: '2026-10-01T01:00:00Z', actor: { login: 'dev-a' }, label: { name: 'bug' } },
    { __typename: 'AssignedEvent', createdAt: '2026-10-01T02:00:00Z', actor: { login: 'dev-a' }, assignee: { login: 'dev-b' } },
    { __typename: 'MilestonedEvent', createdAt: '2026-10-01T03:00:00Z', actor: null, milestoneTitle: 'v1.10' },
    { __typename: 'RenamedTitleEvent', createdAt: '2026-10-01T04:00:00Z', actor: { login: 'dev-a' }, previousTitle: 'a', currentTitle: 'b' },
    { __typename: 'CrossReferencedEvent', createdAt: '2026-10-01T05:00:00Z', actor: { login: 'dev-a' }, source: { number: 55, repository: { name: 'otzaria' } } },
    { __typename: 'CrossReferencedEvent', createdAt: '2026-10-01T06:00:00Z', actor: { login: 'dev-a' }, source: { number: 99, repository: { name: 'secret-plan' } } },
    { __typename: 'ClosedEvent', createdAt: '2026-10-01T07:00:00Z', actor: { login: 'dev-a' } },
    { __typename: 'SomethingNew', createdAt: '2026-10-01T08:00:00Z' },
  ] },
  ...over,
})
const pr = (over = {}) => ({
  id: 'PR_1', number: 55, title: 'תיקון', url: 'https://github.com/Otzaria/otzaria/pull/55', state: 'MERGED', merged: true, body: 'גוף', createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-02T00:00:00Z', closedAt: '2026-11-02T00:00:00Z', mergedAt: '2026-11-02T00:00:00Z', author: { login: 'dev-a' },
  comments: { totalCount: 0, nodes: [] },
  closingIssuesReferences: { nodes: [{ number: 7, title: 'באג', state: 'CLOSED', repository: { name: 'otzaria' } }, { number: 9, title: 'סודי', state: 'OPEN', repository: { name: 'secret-plan' } }] },
  latestReviews: { nodes: [{ author: { login: 'dev-b' }, state: 'APPROVED', submittedAt: '2026-11-02T00:00:00Z' }] },
  timelineItems: { nodes: [{ __typename: 'MergedEvent', createdAt: '2026-11-02T00:00:00Z', actor: { login: 'dev-b' } }, { __typename: 'ReviewRequestedEvent', createdAt: '2026-11-01T10:00:00Z', actor: { login: 'dev-a' }, requestedReviewer: { login: 'dev-b' } }] },
  ...over,
})

function withOwners(value) {
  if (!value || typeof value !== 'object') return value
  if (value.repository && !value.repository.owner) value.repository.owner = { login: 'Otzaria' }
  for (const child of Object.values(value)) withOwners(child)
  return value
}

function setup({ login = null, permission = 'none', node = issue(), field = 'issue' } = {}) {
  const gh = createFakeGithub({
    rest: { '/orgs/Otzaria/repos': REPOS },
    status: { '/repos/Otzaria/secret-plan/collaborators/': { status: 200, data: { permission } } },
    graphql: async () => ({ repository: { [field]: withOwners(node) } }),
  })
  return { gh, access: createRepoAccess({ github: gh, org: 'Otzaria', login }) }
}
const get = (s, over = {}) => fetchItemDetails({ github: s.gh, access: s.access, org: 'Otzaria', kind: 'issue', repo: 'otzaria', number: 7, ...over })

test('פרטי issue: תוכן, תגובות, משימות משנה, תלויות, PR מקושרים והיסטוריה', async () => {
  const d = await get(setup())
  assert.equal(d.key, 'otzaria#7')
  assert.equal(d.state, 'open')
  assert.equal(d.author, 'reporter')
  assert.equal(d.body, 'תיאור **מודגש** <script>alert(1)</script>', 'הגוף חוזר כטקסט גולמי; הרכיב מציג אותו כטקסט בלבד, לא כ-HTML')
  assert.deepEqual(d.comments.map((c) => [c.id, c.author]), [['C1', 'dev-a'], ['C2', null]])
  assert.equal(d.commentsTotal, 2)
  assert.deepEqual(d.subIssues, [{ key: 'otzaria#8', title: 'משנה', state: 'open' }])
  assert.deepEqual(d.linkedPrs.map((p) => [p.key, p.state, p.merged, p.draft]), [['otzaria#55', 'open', false, false]])
  assert.deepEqual(d.activity.map((a) => a.type), ['labeled', 'assigned', 'milestoned', 'renamed', 'crossReferenced', 'closed'])
  assert.deepEqual(d.activity[0], { type: 'labeled', at: '2026-10-01T01:00:00Z', actor: 'dev-a', detail: { label: 'bug' } })
  assert.deepEqual(d.activity[3].detail, { from: 'a', to: 'b' })
  assert.equal(d.reportLink, null)
})

test('הפניות למאגר שהצופה לא רואה (תלות, PR, התייחסות בהיסטוריה) מוסרות — בלי רמז', async () => {
  const d = await get(setup())
  assert.deepEqual(d.blockedBy.map((b) => b.key), ['otzaria#3'])
  assert.ok(!JSON.stringify(d).includes('secret-plan'))
  const withAccess = await get(setup({ login: 'dev-a', permission: 'write' }))
  assert.deepEqual(withAccess.blockedBy.map((b) => b.key), ['otzaria#3', 'secret-plan#4'])
})

test('מאגר פרטי שהצופה לא מורשה אליו: null, בלי אף שאילתה, זהה למאגר שלא קיים', async () => {
  const s = setup()
  assert.equal(await get(s, { repo: 'secret-plan' }), null)
  assert.equal(await get(s, { repo: 'no-such-repo' }), null)
  assert.ok(!s.gh.calls.some((c) => c.kind === 'graphql'))
})

test('פריט שלא קיים ב-GitHub: null', async () => {
  const s = setup({ node: null })
  assert.equal(await get(s), null)
})

test('גוף ותגובות ארוכים נחתכים עם סימון; מספר התגובות הכולל נשמר', async () => {
  const long = 'א'.repeat(DETAILS_LIMITS.body + 50)
  const many = { totalCount: 80, nodes: Array.from({ length: 30 }, (_, i) => ({ id: `C${i}`, createdAt: '2026-10-02T00:00:00Z', author: { login: 'x' }, body: 'ב'.repeat(DETAILS_LIMITS.comment + 5) })) }
  const d = await get(setup({ node: issue({ body: long, comments: many }) }))
  assert.equal(d.body.length, DETAILS_LIMITS.body)
  assert.equal(d.bodyTruncated, true)
  assert.equal(d.commentsTotal, 80)
  assert.equal(d.comments.length, 30)
  assert.equal(d.comments[0].truncated, true)
  assert.equal(d.comments[0].body.length, DETAILS_LIMITS.comment)
})

test('גוף ריק או חסר', async () => {
  const d = await get(setup({ node: issue({ body: null }) }))
  assert.equal(d.body, '')
  assert.equal(d.bodyTruncated, false)
})

test('פרטי PR: סקירות, איסויים שייסגרו (מסונן), היסטוריה', async () => {
  const d = await get(setup({ node: pr(), field: 'pullRequest' }), { kind: 'pr', number: 55 })
  assert.equal(d.kind, 'pr')
  assert.equal(d.state, 'closed')
  assert.equal(d.merged, true)
  assert.deepEqual(d.closingIssues, [{ key: 'otzaria#7', title: 'באג', state: 'closed' }])
  assert.deepEqual(d.reviews, [{ author: 'dev-b', state: 'APPROVED' }])
  assert.deepEqual(d.activity.map((a) => a.type), ['merged', 'reviewRequested'])
  assert.ok(!JSON.stringify(d).includes('secret-plan'))
})

test('בדיקת בקשה: סוג, שם מאגר ומספר תקינים בלבד', () => {
  assert.equal(isValidDetailsRequest({ kind: 'issue', repo: 'otzaria', number: '12' }), true)
  assert.equal(isValidDetailsRequest({ kind: 'pr', repo: 'Otzaria_Website', number: 1 }), true)
  for (const bad of [{ kind: 'x', repo: 'a', number: 1 }, { kind: 'issue', repo: '../a', number: 1 }, { kind: 'issue', repo: 'a', number: '0' }, { kind: 'issue', repo: 'a', number: '1e3' }, { kind: 'issue', repo: 'a', number: '99999999' }, { kind: 'issue', repo: '', number: 1 }]) {
    assert.equal(isValidDetailsRequest(bad), false, JSON.stringify(bad))
  }
})


test('references in another organization cannot inherit access from a same-named local repository', async () => {
  const foreign = { number: 999, title: 'private foreign title', state: 'OPEN', repository: { name: 'otzaria', owner: { login: 'OtherOrg' } } }
  const node = issue({ subIssues: { nodes: [foreign] }, blockedBy: { nodes: [foreign] }, closedByPullRequestsReferences: { nodes: [foreign] }, timelineItems: { nodes: [{ __typename: 'CrossReferencedEvent', source: foreign }] } })
  const d = await get(setup({ node }))
  assert.deepEqual(d.subIssues, [])
  assert.deepEqual(d.blockedBy, [])
  assert.deepEqual(d.linkedPrs, [])
  assert.deepEqual(d.activity, [])
  assert.ok(!JSON.stringify(d).includes('private foreign title'))
  const p = await get(setup({ field: 'pullRequest', node: pr({ closingIssuesReferences: { nodes: [foreign] } }) }), { kind: 'pr' })
  assert.deepEqual(p.closingIssues, [])
})

test('subIssuesTotal: כשיש עמוד נוסף מוצג "N+" (לא סכום מנופח); בלעדיו — הסכום המדויק בניכוי נסתרים', async () => {
  const sub = (n, repo = 'otzaria') => ({ number: n, title: `m${n}`, state: 'OPEN', repository: { name: repo } })
  const paged = setup({ node: issue({ subIssues: { totalCount: 45, pageInfo: { hasNextPage: true }, nodes: [sub(1), sub(2), sub(3, 'secret-plan')] } }) })
  assert.equal((await get(paged)).subIssuesTotal, '2+')
  const whole = setup({ node: issue({ subIssues: { totalCount: 3, pageInfo: { hasNextPage: false }, nodes: [sub(1), sub(2), sub(3, 'secret-plan')] } }) })
  assert.equal((await get(whole)).subIssuesTotal, 2)
})
