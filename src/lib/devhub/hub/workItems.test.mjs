/**
 * המרת צמתי GraphQL לשורת WorkItem אחידה (workItems.js). הרצה: node --test src/lib/devhub/hub/workItems.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { attachLinkedPrState, computeSource, deriveIssueWaitingOn, issueNodeToWorkItem, prNodesToWorkItems } from './workItems.js'
import { issueNode, makeIssue, prNode } from './testing/fixtures.js'

const NOW = Date.parse('2026-12-01T00:00:00Z')
const descriptors = [
  { repo: 'otzaria', heName: 'אוצריא', area: 'ליבת התוכנה', private: false, archived: false, fork: false, active: true, maintainers: ['Y-PLONI'] },
  { repo: 'otzaria-library', heName: 'ספריית אוצריא', area: 'ספרייה ונתונים', private: false, archived: false, fork: false, active: true, maintainers: [] },
]
const ctx = { descriptors, now: NOW }

test('issue: מיפוי שדות לפי החוזה (מפתח, מצב, מקור, תוויות, מטפלים, סוג, עדיפות, Effort, גרסה, לוח עבודה)', () => {
  const it = issueNodeToWorkItem(issueNode(), ctx)
  assert.equal(it.kind, 'issue')
  assert.equal(it.key, 'otzaria#7')
  assert.equal(it.nodeId, 'I_node1')
  assert.equal(it.repoHe, 'אוצריא')
  assert.equal(it.state, 'open')
  assert.equal(it.source, 'human')
  assert.deepEqual(it.labels, ['bug', 'good first issue'])
  assert.deepEqual(it.assignees, ['dev-a'])
  assert.equal(it.issueType, 'Bug')
  assert.equal(it.priority, 'High')
  assert.equal(it.effort, 'M')
  assert.equal(it.status, 'בעבודה')
  assert.equal(it.area, 'חיפוש')
  assert.equal(it.areaSource, 'project')
  assert.equal(it.version.raw, '1.10.0')
  assert.deepEqual(it.milestone, { title: 'v1.10.0', dueOn: '2027-01-01T00:00:00Z', number: 4 })
  assert.equal(it.commentsCount, 3)
  assert.deepEqual(it.maintainers, [{ login: 'Y-PLONI', inferred: true }])
  assert.equal(it.reportLink, null)
})

test('issue: בלי לוח עבודה — התחום של המאגר (מסומן), בלי סטטוס; סגור עם סיבה', () => {
  const it = issueNodeToWorkItem(issueNode({ projectItems: { nodes: [] }, issueFieldValues: { nodes: [] }, state: 'CLOSED', stateReason: 'NOT_PLANNED', closedAt: '2026-11-28T00:00:00Z', issueType: null, milestone: null }), ctx)
  assert.equal(it.status, null)
  assert.equal(it.area, 'ליבת התוכנה')
  assert.equal(it.areaSource, 'repo')
  assert.equal(it.state, 'closed')
  assert.equal(it.stateReason, 'not_planned')
  assert.equal(it.version, null)
  assert.equal(it.priority, null)
})

test('הפניות למאגרים שהצופה לא רואה נזרקות: תלויות, אב, PR מקושר, ו"חסום" לא נקבע על סמכן', () => {
  const node = issueNode({
    blockedBy: { nodes: [{ number: 3, state: 'OPEN', repository: { name: 'secret-plan' } }] },
    parent: { number: 9, repository: { name: 'secret-plan' } },
    closedByPullRequestsReferences: { nodes: [{ id: 'PR_x', number: 5, state: 'OPEN', merged: false, isDraft: false, repository: { name: 'secret-plan' } }] },
  })
  const it = issueNodeToWorkItem(node, ctx)
  assert.deepEqual(it.blockedBy, [])
  assert.equal(it.blocked, false, 'חסימה ע"י פריט במאגר שלא נראה לא נחשפת אפילו כערך בוליאני')
  assert.equal(it.parent, null)
  assert.deepEqual(it.linkedPrs, [])
  assert.ok(!JSON.stringify(it).includes('secret-plan'))
})

test('תלויות גלויות: חסום לפי issue פתוח, לפי תווית blocked; issue סגור אינו חוסם', () => {
  const open = issueNodeToWorkItem(issueNode({ blockedBy: { nodes: [{ number: 3, state: 'OPEN', repository: { name: 'otzaria' } }, { number: 4, state: 'CLOSED', repository: { name: 'otzaria' } }] } }), ctx)
  assert.equal(open.blocked, true)
  assert.deepEqual(open.blockedBy, ['otzaria#3', 'otzaria#4'])
  const closedOnly = issueNodeToWorkItem(issueNode({ blockedBy: { nodes: [{ number: 4, state: 'CLOSED', repository: { name: 'otzaria' } }] } }), ctx)
  assert.equal(closedOnly.blocked, false)
  assert.equal(issueNodeToWorkItem(issueNode({ labels: { nodes: [{ name: 'Blocked' }] } }), ctx).blocked, true)
  assert.equal(issueNodeToWorkItem(issueNode({ labels: { nodes: [{ name: 'חסום' }] } }), ctx).blocked, true)
})

test('אב ומשימות משנה; PR מקושר מוצג עם מפתח, מצב וטיוטה', () => {
  const it = issueNodeToWorkItem(issueNode({
    parent: { number: 2, repository: { name: 'otzaria' } }, subIssuesSummary: { total: 4, completed: 1 },
    closedByPullRequestsReferences: { nodes: [{ id: 'PR_a', number: 55, state: 'OPEN', merged: false, isDraft: true, repository: { name: 'otzaria' } }, { id: 'PR_b', number: 50, state: 'MERGED', merged: true, isDraft: false, repository: { name: 'otzaria' } }] },
  }), ctx)
  assert.equal(it.parent, 'otzaria#2')
  assert.deepEqual(it.subIssues, { total: 4, completed: 1 })
  assert.deepEqual(it.linkedPrs, [
    { key: 'otzaria#55', state: 'open', merged: false, draft: true, ci: 'unknown' },
    { key: 'otzaria#50', state: 'closed', merged: true, draft: false, ci: 'unknown' },
  ])
})

test('computeSource: אדם / אוטומציה / סוכן / לא ידוע, ועם ראיה', () => {
  assert.deepEqual(computeSource({ login: 'dev-a', type: 'User', branch: 'fix-x' }), { source: 'human', basis: 'none' })
  assert.deepEqual(computeSource({ login: null }), { source: 'unknown', basis: 'none' })
  assert.deepEqual(computeSource({ login: 'dependabot[bot]', type: 'Bot' }), { source: 'automation', basis: 'author-type' })
  assert.deepEqual(computeSource({ login: 'otzaria-bot', type: 'User' }), { source: 'automation', basis: 'login' })
  assert.deepEqual(computeSource({ login: 'dev-a', type: 'User', branch: 'dependabot/npm/x' }), { source: 'automation', basis: 'branch' })
  assert.deepEqual(computeSource({ login: 'dev-a', type: 'User', branch: 'claude/fix-search' }), { source: 'agent', basis: 'branch' })
  assert.deepEqual(computeSource({ login: 'Copilot', type: 'Bot' }), { source: 'agent', basis: 'login' })
})

test('waitingOn של issue: סיווג, מידע, שחרור, PR פתוח, סקירה, מטפל', () => {
  const w = (o) => deriveIssueWaitingOn(makeIssue(o))
  assert.equal(w({ state: 'closed' }), 'none')
  assert.equal(w({ status: 'ממתין לסיווג' }), 'triage')
  assert.equal(w({ status: 'ממתין למידע' }), 'info')
  assert.equal(w({ status: 'מוזג – טרם שוחרר' }), 'release')
  assert.equal(w({ linkedPrs: [{ key: 'a#1', state: 'open', merged: false, draft: true, ci: 'passing' }] }), 'author')
  assert.equal(w({ linkedPrs: [{ key: 'a#1', state: 'open', merged: false, draft: false, ci: 'failing' }] }), 'author')
  assert.equal(w({ linkedPrs: [{ key: 'a#1', state: 'open', merged: false, draft: false, ci: 'pending' }] }), 'ci')
  assert.equal(w({ linkedPrs: [{ key: 'a#1', state: 'open', merged: false, draft: false, ci: 'passing' }] }), 'reviewer')
  assert.equal(w({ status: 'בסקירה' }), 'reviewer')
  assert.equal(w({ assignees: ['dev-a'] }), 'none')
  assert.equal(w({}), 'maintainer')
})

test('PR: מיפוי שדות, סיווג CI ו"ממתין ל"', () => {
  const [pr] = prNodesToWorkItems([prNode()], ctx)
  assert.equal(pr.kind, 'pr')
  assert.equal(pr.key, 'otzaria#55')
  assert.equal(pr.state, 'open')
  assert.equal(pr.merged, false)
  assert.equal(pr.ci, 'passing')
  assert.equal(pr.reviewDecision, 'APPROVED')
  assert.equal(pr.mergeable, 'MERGEABLE')
  assert.deepEqual(pr.closingIssues, ['otzaria#7'])
  assert.deepEqual(pr.requestedReviewers, ['dev-b'])
  assert.deepEqual(pr.reviewers, ['dev-b'])
  assert.deepEqual(pr.assignees, ['dev-a'])
  assert.equal(pr.baseRef, 'dev')
  assert.equal(pr.headRef, 'fix-search')
  assert.equal(pr.waitingOn, 'maintainer')
  assert.equal(pr.readyToMerge, true)
  assert.equal(pr.idleDays, 6)
})

test('PR: ירוק בלבד אינו "מוכן למיזוג" כש-CI result דולג; טיוטה והתנגשות ממתינות לכותב', () => {
  const skipped = prNode({ commits: { nodes: [{ commit: { committedDate: '2026-11-24T08:00:00Z', statusCheckRollup: { state: 'SUCCESS', contexts: { pageInfo: { hasNextPage: false }, nodes: [{ __typename: 'CheckRun', name: 'CI result', conclusion: 'SKIPPED', status: 'COMPLETED' }] } } } }] } })
  assert.equal(prNodesToWorkItems([skipped], ctx)[0].readyToMerge, false)
  assert.equal(prNodesToWorkItems([prNode({ isDraft: true })], ctx)[0].waitingOn, 'author')
  assert.equal(prNodesToWorkItems([prNode({ mergeable: 'CONFLICTING' })], ctx)[0].waitingOn, 'author')
  assert.equal(prNodesToWorkItems([prNode({ reviewDecision: 'REVIEW_REQUIRED', reviewRequests: { nodes: [] } })], ctx)[0].waitingOn, 'maintainer')
  assert.equal(prNodesToWorkItems([prNode({ reviewDecision: 'REVIEW_REQUIRED' })], ctx)[0].waitingOn, 'reviewer')
})

test('PR ממוזג וסגור: waitingOn none, merged ו-closedAt', () => {
  const [merged] = prNodesToWorkItems([prNode({ state: 'MERGED', merged: true, mergedAt: '2026-11-27T00:00:00Z', closedAt: '2026-11-27T00:00:00Z' })], ctx)
  assert.equal(merged.state, 'closed')
  assert.equal(merged.merged, true)
  assert.equal(merged.waitingOn, 'none')
  assert.equal(merged.readyToMerge, false)
  assert.equal(merged.closedAt, '2026-11-27T00:00:00Z')
  const [closed] = prNodesToWorkItems([prNode({ state: 'CLOSED', closedAt: '2026-11-27T00:00:00Z' })], ctx)
  assert.equal(closed.merged, false)
})

test('PR מוערם: תלות ב-PR אחר לפי ענף הבסיס; הפניות לאיסו במאגר שלא נראה נזרקות', () => {
  const base = prNode({ number: 1, headRefName: 'feature-a' })
  const stacked = prNode({
    id: 'PR_2', number: 2, baseRefName: 'feature-a', headRefName: 'feature-b',
    closingIssuesReferences: { nodes: [{ number: 8, repository: { name: 'secret-plan', owner: { login: 'Otzaria' } } }, { number: 9, repository: { name: 'otzaria', owner: { login: 'Otzaria' } } }] },
  })
  const [, s] = prNodesToWorkItems([base, stacked], ctx)
  assert.equal(s.stackedOn, 'otzaria#1')
  assert.deepEqual(s.closingIssues, ['otzaria#9'])
  assert.ok(!JSON.stringify(s).includes('secret-plan'))
})

test('PR של סוכן לפי שם הענף, עם ראיה', () => {
  const [pr] = prNodesToWorkItems([prNode({ headRefName: 'claude/fix-x' })], ctx)
  assert.equal(pr.source, 'agent')
  assert.equal(pr.sourceBasis, 'branch')
})

test('attachLinkedPrState: מצב ה-CI של PR מקושר נלקח מה-PR שנטען; בלעדיו — לא ידוע', () => {
  const failing = prNode({ number: 55, commits: { nodes: [{ commit: { committedDate: '2026-11-24T08:00:00Z', statusCheckRollup: { state: 'FAILURE', contexts: { pageInfo: { hasNextPage: false }, nodes: [{ __typename: 'CheckRun', name: 'build', conclusion: 'FAILURE', status: 'COMPLETED' }] } } } }] } })
  const [pr] = prNodesToWorkItems([failing], ctx)
  const issue = issueNodeToWorkItem(issueNode({ closedByPullRequestsReferences: { nodes: [{ id: 'PR_node1', number: 55, state: 'OPEN', merged: false, isDraft: false, repository: { name: 'otzaria' } }, { id: 'PR_z', number: 56, state: 'OPEN', merged: false, isDraft: false, repository: { name: 'otzaria' } }] } }), ctx)
  assert.equal(issue.waitingOn, 'reviewer')
  const [out] = attachLinkedPrState([issue], [pr])
  assert.deepEqual(out.linkedPrs.map((p) => [p.key, p.ci]), [['otzaria#55', 'failing'], ['otzaria#56', 'unknown']])
  assert.equal(out.waitingOn, 'author', 'ה-waitingOn מחושב מחדש אחרי שמצב ה-CI ידוע')
  assert.equal(issue.linkedPrs[0].ci, 'unknown', 'הקלט לא משתנה')
})


test('issue references must belong to the configured organization, including same-name repositories', () => {
  const foreign = { id: 'foreign', number: 999, state: 'OPEN', repository: { name: 'otzaria', owner: { login: 'OtherOrg' } } }
  const item = issueNodeToWorkItem(issueNode({ parent: foreign, blockedBy: { nodes: [foreign] }, closedByPullRequestsReferences: { nodes: [foreign] } }), { ...ctx, org: 'Otzaria' })
  assert.equal(item.parent, null)
  assert.equal(item.blocked, false)
  assert.deepEqual(item.blockedBy, [])
  assert.deepEqual(item.linkedPrs, [])
})
