/**
 * חישוב שלב PR (prStage), סטטוס issue (issueStatus) והמרת עובדות PR מ-GraphQL (prFacts) — פונקציות טהורות.
 * הרצה: node --test src/lib/devhub/automation/statusLogic.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computePrStage } from './prStage.js'
import { computeIssueStatus } from './issueStatus.js'
import { PR_FACTS_FIELDS, prFactsFromNode } from './prFacts.js'
import { NATIVE_STATUSES, nativeKeyFromId } from './statusLabels.js'

const HEAD = 'a'.repeat(40)
/** PR מוכן למיזוג בכל המובנים; כל בדיקה משנה גורם אחד */
const pr = (o = {}) => ({
  key: 'otzaria#10', state: 'open', merged: false, draft: false, author: 'dev-a', headSha: HEAD, baseSha: 'b'.repeat(40),
  mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', labels: [],
  ci: { sha: HEAD, state: 'passing', checks: { build: 'success', test: 'success' }, didNotRun: false },
  reviews: { decision: 'APPROVED', approvals: [{ login: 'dev-b', sha: HEAD }], changesRequestedBy: [] },
  threads: { unresolved: 0 },
  protection: { known: true, requiredChecks: ['build', 'test'], strict: false, requiredApprovals: 1 },
  dependsOn: [], mergeQueue: { queued: false },
  ...o,
})

test('PR: כשהכול מאומת — מועמד למיזוג, וההחלטה למזג נשארת למתחזק', () => {
  const r = computePrStage(pr())
  assert.equal(r.stage, 'merge-candidate')
  assert.equal(r.mergeCandidate, true)
  assert.equal(r.waitingFor.code, 'maintainer')
  assert.equal(r.stageHe, 'מועמד למיזוג')
})

test('PR: בדיקות ירוקות בלבד, בלי אף סקירה — לעולם לא מועמד למיזוג', () => {
  for (const reviews of [{ decision: null, approvals: [], changesRequestedBy: [] }, { decision: 'REVIEW_REQUIRED', approvals: [], changesRequestedBy: [] }]) {
    const r = computePrStage(pr({ reviews, protection: { known: true, requiredChecks: ['build'], strict: false, requiredApprovals: 0 } }))
    assert.equal(r.stage, 'waiting-review')
    assert.equal(r.mergeCandidate, false)
    assert.equal(r.waitingFor.code, 'reviewer')
  }
})

test('PR: CI שהתאים לקומיט קודם אינו נחשב — ממתין לבדיקות על ה-head הנוכחי', () => {
  const r = computePrStage(pr({ ci: { sha: 'c'.repeat(40), state: 'passing', checks: { build: 'success', test: 'success' } } }))
  assert.equal(r.stage, 'waiting-ci')
  assert.match(r.reasons.join(' '), /קומיט קודם/)
  assert.equal(computePrStage(pr({ ci: { sha: null, state: 'passing', checks: {} } })).mergeCandidate, false)
})

test('PR: בדיקה נדרשת חסרה / דולגה / רצה — לא מועמד; נכשלה — בדיקות נכשלו; "CI result" שדולג לא נחשב ירוק', () => {
  assert.equal(computePrStage(pr({ ci: { sha: HEAD, state: 'passing', checks: { build: 'success' } } })).stage, 'waiting-ci')
  assert.equal(computePrStage(pr({ ci: { sha: HEAD, state: 'passing', checks: { build: 'success', test: 'skipped' } } })).stage, 'waiting-ci')
  assert.equal(computePrStage(pr({ ci: { sha: HEAD, state: 'passing', checks: { build: 'success', test: 'pending' } } })).stage, 'waiting-ci')
  assert.equal(computePrStage(pr({ ci: { sha: HEAD, state: 'passing', checks: { build: 'success', test: 'failure' } } })).stage, 'ci-failed')
  assert.equal(computePrStage(pr({ ci: { sha: HEAD, state: 'passing', checks: { build: 'success', test: 'success' }, didNotRun: true } })).mergeCandidate, false)
  assert.equal(computePrStage(pr({ ci: { sha: HEAD, state: 'failing', checks: {} } })).waitingFor.code, 'author')
})

test('PR: אישור על קומיט קודם, אישור המחבר עצמו ואישור שבוטל — לא נחשבים', () => {
  const stale = computePrStage(pr({ reviews: { decision: 'APPROVED', approvals: [{ login: 'dev-b', sha: 'd'.repeat(40) }], changesRequestedBy: [] } }))
  assert.equal(stale.stage, 'waiting-review')
  assert.match(stale.reasons.join(' '), /קומיט קודם/)
  assert.equal(computePrStage(pr({ reviews: { decision: 'APPROVED', approvals: [{ login: 'dev-a', sha: HEAD }], changesRequestedBy: [] } })).mergeCandidate, false)
  assert.equal(computePrStage(pr({ reviews: { decision: 'APPROVED', approvals: [{ login: 'dev-b', sha: HEAD, dismissed: true }], changesRequestedBy: [] } })).mergeCandidate, false)
  assert.equal(computePrStage(pr({ reviews: { decision: 'APPROVED', approvals: [{ login: 'dev-b', sha: 'd'.repeat(40) }], changesRequestedBy: [] } }), { requireApprovalOnHead: false }).mergeCandidate, true, 'מדיניות מפורשת מתירה')
})

test('PR: טיוטה, התנגשות, בקשת שינויים, שרשורים פתוחים, עדכון מול base — כל אחד בשלב שלו ובעברית', () => {
  assert.deepEqual([computePrStage(pr({ draft: true })).stage, computePrStage(pr({ draft: true })).waitingFor.code], ['draft', 'author'])
  assert.equal(computePrStage(pr({ mergeable: 'CONFLICTING' })).stage, 'conflicts')
  assert.equal(computePrStage(pr({ mergeStateStatus: 'DIRTY' })).stage, 'conflicts')
  assert.equal(computePrStage(pr({ reviews: { decision: 'CHANGES_REQUESTED', approvals: [], changesRequestedBy: ['dev-b'] } })).stage, 'changes-requested')
  const threads = computePrStage(pr({ threads: { unresolved: 2 } }))
  assert.equal(threads.stage, 'waiting-author')
  assert.match(threads.reasons[0], /2 שרשורי סקירה/)
  assert.equal(computePrStage(pr({ mergeStateStatus: 'BEHIND' })).stage, 'needs-base-update')
  assert.equal(computePrStage(pr({ protection: { known: true, requiredChecks: ['build', 'test'], strict: true, requiredApprovals: 1 }, ci: { sha: HEAD, baseSha: 'e'.repeat(40), state: 'passing', checks: { build: 'success', test: 'success' } } })).stage, 'needs-base-update')
  assert.equal(computePrStage(pr({ merged: true, state: 'closed' })).stage, 'merged')
  assert.equal(computePrStage(pr({ state: 'closed' })).stage, 'closed')
})

test('PR: כללי הגנה לא ידועים, תלות פתוחה, מצב מיזוג לא מחושב ושרשורים לא ידועים — חוסמים "מועמד" עם סיבה', () => {
  const unknown = computePrStage(pr({ protection: { known: false, requiredChecks: [], strict: false, requiredApprovals: 0 } }))
  assert.equal(unknown.mergeCandidate, false)
  assert.equal(unknown.blockers[0].code, 'unverified-protection')
  assert.equal(computePrStage(pr({ protection: { known: false, requiredChecks: [], strict: false, requiredApprovals: 0 } }), { allowUnknownProtection: true }).mergeCandidate, true)
  const dep = computePrStage(pr({ dependsOn: [{ key: 'otzaria#9', merged: false }] }))
  assert.equal(dep.mergeCandidate, false)
  assert.equal(dep.waitingFor.code, 'dependency')
  assert.equal(computePrStage(pr({ dependsOn: [{ key: 'otzaria#9', merged: true }] })).mergeCandidate, true)
  assert.equal(computePrStage(pr({ mergeable: 'UNKNOWN' })).mergeCandidate, false)
  assert.equal(computePrStage(pr({ threads: null })).mergeCandidate, false)
})

test('PR: תווית מועמד — מוצעת רק למועמד אמיתי, ומוצע להסירה כשכבר אינו כזה', () => {
  assert.deepEqual(computePrStage(pr(), { candidateLabel: 'ready' }).labelProposal, { add: 'ready' })
  assert.equal(computePrStage(pr(), { candidateLabel: null }).labelProposal, null)
  assert.deepEqual(computePrStage(pr({ labels: ['ready'], mergeable: 'CONFLICTING' }), { candidateLabel: 'ready' }).labelProposal, { remove: 'ready' })
  assert.equal(computePrStage(pr({ reviews: { decision: null, approvals: [], changesRequestedBy: [] } }), { candidateLabel: 'ready' }).labelProposal, null)
})

test('prFacts: המרה מצומת GraphQL — CI מה-oid של הקומיט האחרון, הגנה, אישורים, שרשורים; PR_FACTS_FIELDS כולל את השדות', () => {
  for (const f of ['headRefOid', 'mergeStateStatus', 'reviewThreads', 'latestOpinionatedReviews', 'requiredStatusCheckContexts', 'statusCheckRollup']) assert.ok(PR_FACTS_FIELDS.includes(f), f)
  const node = {
    id: 'PR_1', number: 10, state: 'OPEN', merged: false, isDraft: false, headRefOid: HEAD, baseRefOid: 'b'.repeat(40), mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN',
    isInMergeQueue: false, reviewDecision: 'APPROVED', author: { login: 'dev-a' }, repository: { name: 'otzaria', owner: { login: 'Otzaria' } },
    labels: { nodes: [{ name: 'bug' }] }, reviewThreads: { pageInfo: { hasNextPage: false }, nodes: [{ isResolved: true }, { isResolved: false }] },
    latestOpinionatedReviews: { nodes: [{ state: 'APPROVED', author: { login: 'dev-b' }, commit: { oid: HEAD } }] },
    closingIssuesReferences: { nodes: [{ number: 7, repository: { name: 'otzaria', owner: { login: 'Otzaria' } } }] },
    baseRef: { branchProtectionRule: { requiresApprovingReviews: true, requiredApprovingReviewCount: 1, requiredStatusCheckContexts: ['build'], requiresStrictStatusChecks: false, dismissesStaleReviews: true } },
    commits: { nodes: [{ commit: { oid: HEAD, statusCheckRollup: { state: 'SUCCESS', contexts: { pageInfo: { hasNextPage: false }, nodes: [{ __typename: 'CheckRun', name: 'build', conclusion: 'SUCCESS', status: 'COMPLETED' }] } } } }] },
  }
  const f = prFactsFromNode(node)
  assert.equal(f.key, 'otzaria#10')
  assert.equal(f.ci.sha, HEAD)
  assert.deepEqual(f.ci.checks, { build: 'success' })
  assert.equal(f.ci.state, 'passing')
  assert.deepEqual(f.protection, { known: true, requiredChecks: ['build'], strict: false, dismissStale: true, requiredApprovals: 1 })
  assert.deepEqual(f.reviews.approvals, [{ login: 'dev-b', sha: HEAD }])
  assert.equal(f.threads.unresolved, 1)
  assert.deepEqual(f.closes, ['otzaria#7'])
  assert.equal(computePrStage(f).stage, 'waiting-author', 'שרשור פתוח אחד')
  const noRule = prFactsFromNode({ ...node, baseRef: { branchProtectionRule: null }, reviewThreads: { pageInfo: { hasNextPage: false }, nodes: [] } })
  assert.equal(noRule.protection.known, false)
  assert.equal(computePrStage(noRule).mergeCandidate, false, 'בלי כלל הגנה ידוע — לא מועמד')
  assert.equal(prFactsFromNode({ ...node, reviewThreads: { pageInfo: { hasNextPage: true }, nodes: [] } }).threads.unresolved, null)
  assert.equal(prFactsFromNode({ ...node, commits: { nodes: [{ commit: { oid: 'f'.repeat(40), statusCheckRollup: node.commits.nodes[0].commit.statusCheckRollup } }] } }).ci.sha, 'f'.repeat(40))
})

// ===== issue =====
const issue = (o = {}) => ({
  key: 'otzaria#7', nodeId: 'I_7', state: 'open', stateReason: null, assignees: [], triaged: true, awaitingInfo: false,
  current: { nativeStatus: 'Todo', projectStatus: 'מוכן לטיפול' }, capabilities: { nativeStatuses: true },
  prs: [], subIssues: null, blockedBy: [], release: null, manual: null, ...o,
})
const prRef = (o = {}) => ({ key: 'otzaria#10', state: 'open', merged: false, draft: false, stage: 'waiting-review', closes: ['otzaria#7'], ...o })

test('issue: חדש וטרם סווג — Backlog וממתין לסיווג; סווג בלי מטפל — Todo וממתין למפתח; מזהים מקוריים נשמרים בצד העברית', () => {
  const fresh = computeIssueStatus(issue({ triaged: false, current: { nativeStatus: null, projectStatus: null } }))
  assert.equal(fresh.native.key, 'BACKLOG')
  assert.equal(fresh.native.id, 'Backlog')
  assert.equal(fresh.native.he, 'צבר')
  assert.equal(fresh.waitingFor.code, 'triage')
  assert.deepEqual(fresh.transitions.map((t) => [t.field, t.to]), [['native', 'Backlog'], ['project', 'ממתין לסיווג']])
  const triaged = computeIssueStatus(issue())
  assert.equal(triaged.native.id, 'Todo')
  assert.equal(triaged.waitingFor.code, 'developer')
  assert.equal(triaged.changed, false)
  assert.equal(nativeKeyFromId('In progress'), 'IN_PROGRESS')
  assert.equal(NATIVE_STATUSES.NOT_PLANNED.id, 'Not planned')
})

test('issue: משויך ללא PR נשאר Todo כברירת מחדל ו-In progress רק לפי מדיניות; PR בטיוטה — In progress; PR מוכן — In review', () => {
  assert.equal(computeIssueStatus(issue({ assignees: ['dev-a'] })).native.key, 'TODO')
  assert.equal(computeIssueStatus(issue({ assignees: ['dev-a'] }), { assignedMeansInProgress: true }).native.key, 'IN_PROGRESS')
  const draft = computeIssueStatus(issue({ assignees: ['dev-a'], prs: [prRef({ draft: true, stage: 'draft' })] }))
  assert.equal(draft.native.key, 'IN_PROGRESS')
  assert.equal(draft.waitingFor.code, 'author')
  const review = computeIssueStatus(issue({ prs: [prRef({ stage: 'ci-failed' })] }))
  assert.equal(review.native.key, 'IN_REVIEW')
  assert.equal(review.waitingFor.code, 'author', 'CI נכשל — ממתין לתיקון של המחבר, בלי מצב כפול')
  assert.equal(computeIssueStatus(issue({ prs: [prRef({ stage: 'changes-requested' })] })).waitingFor.code, 'author')
  assert.equal(computeIssueStatus(issue({ prs: [prRef({ stage: 'merge-candidate' })] })).waitingFor.code, 'maintainer')
})

test('issue: כמה PR לאותו issue — "ממתין ל-" לפי הקרוב ביותר למיזוג; PR משותף למספר issues מתועד', () => {
  const r = computeIssueStatus(issue({ prs: [prRef({ key: 'otzaria#11', stage: 'conflicts' }), prRef({ key: 'otzaria#12', stage: 'waiting-review' })] }))
  assert.equal(r.native.key, 'IN_REVIEW')
  assert.equal(r.waitingFor.code, 'reviewer')
  assert.match(r.reasons.join(' '), /otzaria#12/)
  const shared = computeIssueStatus(issue({ prs: [prRef({ closes: ['otzaria#7', 'otzaria#8'] })] }))
  assert.match(shared.reasons.join(' '), /מספר issues/)
})

test('issue: PR מוזג — לעולם אין מעבר סגירה, רק הצעה לאישור; עם הפצה נדרשת — ממתין להפצה בלי הצעה', () => {
  const merged = computeIssueStatus(issue({ prs: [prRef({ state: 'closed', merged: true, stage: 'merged' })] }))
  assert.equal(merged.native.key, 'IN_REVIEW')
  assert.deepEqual(merged.proposals.map((p) => [p.type, p.target, p.requiresApproval]), [['propose-close', 'DONE', true]])
  assert.ok(merged.transitions.every((t) => !t.closing && t.to !== 'Done'))
  const unreleased = computeIssueStatus(issue({ prs: [prRef({ state: 'closed', merged: true, stage: 'merged' })], release: { required: true, released: false } }))
  assert.equal(unreleased.waitingFor.code, 'release')
  assert.equal(unreleased.project, 'מוזג – טרם שוחרר')
  assert.equal(unreleased.proposals.length, 0)
  const released = computeIssueStatus(issue({ prs: [prRef({ state: 'closed', merged: true, stage: 'merged' })], release: { required: true, released: true } }))
  assert.equal(released.proposals[0].target, 'DONE')
})

test('issue: משימות משנה — הורה לא מוצע לסגירה עד שכולן הושלמו; חלקי — In progress', () => {
  assert.equal(computeIssueStatus(issue({ subIssues: { total: 3, completed: 1 } })).native.key, 'IN_PROGRESS')
  const partial = computeIssueStatus(issue({ subIssues: { total: 3, completed: 2 }, prs: [prRef({ state: 'closed', merged: true, stage: 'merged' })] }))
  assert.equal(partial.proposals.length, 0, 'PR מוזג אך המשימות לא הושלמו')
  assert.equal(partial.native.key, 'IN_PROGRESS')
  const done = computeIssueStatus(issue({ subIssues: { total: 3, completed: 3 } }))
  assert.equal(done.proposals[0].reasonCode, 'subissues-done')
})

test('issue: PR שנסגר ללא מיזוג חוזר ל-Todo עם התראה; issue שנפתח מחדש — PR שמוזג לפני כן אינו נחשב; תלות פתוחה — ממתין לתלות', () => {
  const closed = computeIssueStatus(issue({ prs: [prRef({ state: 'closed', merged: false, stage: 'closed' })] }))
  assert.equal(closed.native.key, 'TODO')
  assert.equal(closed.attention.length, 1)
  const reopened = computeIssueStatus(issue({ stateReason: 'reopened', reopenedAt: '2026-12-02T00:00:00Z', prs: [prRef({ state: 'closed', merged: true, mergedAt: '2026-12-01T00:00:00Z', stage: 'merged' })] }))
  assert.equal(reopened.proposals.length, 0)
  assert.equal(reopened.native.key, 'TODO')
  const mergedAfter = computeIssueStatus(issue({ stateReason: 'reopened', reopenedAt: '2026-12-02T00:00:00Z', prs: [prRef({ state: 'closed', merged: true, mergedAt: '2026-12-03T00:00:00Z', stage: 'merged' })] }))
  assert.equal(mergedAfter.proposals.length, 1)
  const blocked = computeIssueStatus(issue({ assignees: ['dev-a'], blockedBy: [{ key: 'otzaria#2', state: 'open' }] }))
  assert.equal(blocked.waitingFor.code, 'dependency')
})

test('issue: issue סגור משקף את המציאות (לפי stateReason) ולא כותב סטטוס מובנה; ממתין למידע', () => {
  const done = computeIssueStatus(issue({ state: 'closed', stateReason: 'completed', current: { nativeStatus: 'Done', projectStatus: 'בעבודה' } }))
  assert.equal(done.native.id, 'Done')
  assert.deepEqual(done.transitions, [{ field: 'project', from: 'בעבודה', to: 'הושלם', closing: false }])
  assert.equal(computeIssueStatus(issue({ state: 'closed', stateReason: 'not_planned' })).native.id, 'Not planned')
  assert.equal(computeIssueStatus(issue({ state: 'closed', stateReason: 'duplicate' })).native.id, 'Duplicate')
  assert.equal(computeIssueStatus(issue({ state: 'closed', stateReason: 'not_planned', current: { nativeStatus: 'Not planned', projectStatus: null } })).changed, false)
  const info = computeIssueStatus(issue({ awaitingInfo: true }))
  assert.equal(info.waitingFor.code, 'info')
  assert.equal(info.project, 'ממתין למידע')
})

test('issue: החלטה ידנית של מתחזק מוגנת (בלי מעברים, עם התראה על הסטייה); ללא יכולת סטטוס מובנה — רק Status בלוח', () => {
  const manual = computeIssueStatus(issue({ current: { nativeStatus: 'Backlog', projectStatus: 'ממתין לסיווג' }, manual: { status: 'Backlog', actor: 'maint', at: 't' }, prs: [prRef()] }))
  assert.equal(manual.protected, true)
  assert.deepEqual(manual.transitions, [])
  assert.equal(manual.native.key, 'BACKLOG')
  assert.match(manual.attention[0], /maint/)
  const legacy = computeIssueStatus(issue({ capabilities: { nativeStatuses: false }, current: { nativeStatus: null, projectStatus: 'מוכן לטיפול' }, prs: [prRef()] }))
  assert.deepEqual(legacy.transitions.map((t) => t.field), ['project'])
  assert.equal(legacy.desired.nativeStatus, null)
})

test('issue: digest יציב לאותן עובדות ומשתנה כשהעובדות משתנות', () => {
  const a = computeIssueStatus(issue())
  assert.equal(a.digest, computeIssueStatus(issue()).digest)
  assert.notEqual(a.digest, computeIssueStatus(issue({ assignees: ['x'] })).digest)
})
