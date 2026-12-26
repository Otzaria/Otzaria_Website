import test from 'node:test'
import assert from 'node:assert/strict'
import { derivePrSignals, mergeReadiness, linkedIssuesText, PR_SIGNALS_QUERY, assertQueryOnly } from './prSignals.js'

const node = (over = {}) => ({
  id: 'PR_kwDOx1', number: 7, isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: 'APPROVED', updatedAt: '2026-12-10T08:00:00Z',
  author: { login: 'alice' },
  reviewRequests: { nodes: [] },
  latestReviews: { nodes: [{ state: 'APPROVED', authorAssociation: 'MEMBER', author: { login: 'maint' } }] },
  commits: { nodes: [{ commit: { oid: 'abc', statusCheckRollup: { state: 'SUCCESS', contexts: { totalCount: 3 } } } }] },
  closingIssuesReferences: { nodes: [] },
  baseRef: { name: 'dev', branchProtectionRule: { requiresApprovingReviews: true, requiresStatusChecks: true } },
  ...over,
})
const sig = (over) => derivePrSignals(node(over))
const ci = (state, total = 2) => ({ commits: { nodes: [{ commit: { oid: 'x', statusCheckRollup: state == null ? null : { state, contexts: { totalCount: total } } } }] } })

test('ci: SUCCESS=עבר, FAILURE/ERROR=נכשל, PENDING/EXPECTED=רץ, no rollup or no contexts = לא הופעל, anything else = לא ידוע', () => {
  assert.equal(sig(ci('SUCCESS')).ci, 'עבר')
  assert.equal(sig(ci('FAILURE')).ci, 'נכשל')
  assert.equal(sig(ci('ERROR')).ci, 'נכשל')
  assert.equal(sig(ci('PENDING')).ci, 'רץ')
  assert.equal(sig(ci('EXPECTED')).ci, 'רץ')
  assert.equal(sig(ci(null)).ci, 'לא הופעל')
  assert.equal(sig(ci('SUCCESS', 0)).ci, 'לא הופעל')
  assert.equal(sig(ci('WEIRD')).ci, 'לא ידוע')
  assert.equal(sig({ commits: { nodes: [] } }).ci, 'לא ידוע')
})

test('review: decision from GitHub wins; without a decision, a collaborator approval counts, an outsider approval does not', () => {
  assert.equal(sig({ reviewDecision: 'CHANGES_REQUESTED' }).review, 'נדרשו שינויים')
  assert.equal(sig({ reviewDecision: 'REVIEW_REQUIRED' }).review, 'נדרשת סקירה')
  assert.equal(sig({ reviewDecision: 'APPROVED' }).review, 'אושר')
  const none = { reviewDecision: null }
  assert.equal(sig({ ...none, latestReviews: { nodes: [] } }).review, 'אין דרישה')
  assert.equal(sig({ ...none, latestReviews: { nodes: [{ state: 'APPROVED', authorAssociation: 'MEMBER', author: { login: 'm' } }] } }).review, 'אושר')
  assert.equal(sig({ ...none, latestReviews: { nodes: [{ state: 'APPROVED', authorAssociation: 'NONE', author: { login: 'rando' } }] } }).review, 'אין דרישה', 'approval by a non-collaborator is not an approval')
  assert.equal(sig({ ...none, latestReviews: { nodes: [{ state: 'CHANGES_REQUESTED', authorAssociation: 'NONE', author: { login: 'x' } }, { state: 'APPROVED', authorAssociation: 'OWNER', author: { login: 'o' } }] } }).review, 'נדרשו שינויים')
})

test('conflicts: CONFLICTING/DIRTY=כן, MERGEABLE=לא, UNKNOWN stays לא ידוע (never guessed)', () => {
  assert.equal(sig({ mergeable: 'CONFLICTING' }).conflicts, 'כן')
  assert.equal(sig({ mergeable: 'MERGEABLE', mergeStateStatus: 'DIRTY' }).conflicts, 'כן')
  assert.equal(sig({ mergeable: 'MERGEABLE' }).conflicts, 'לא')
  assert.equal(sig({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }).conflicts, 'לא ידוע')
  assert.equal(sig({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }).mergeabilityPending, true)
})

test('reviewer requests: users and teams, counted, no duplicates', () => {
  const s = sig({ reviewRequests: { nodes: [{ requestedReviewer: { __typename: 'User', login: 'bob' } }, { requestedReviewer: { __typename: 'Team', slug: 'maintainers' } }, { requestedReviewer: { __typename: 'User', login: 'bob' } }, { requestedReviewer: null }] } })
  assert.deepEqual(s.reviewRequests, ['bob', 'team:maintainers'])
})

test('waiting-on: draft / conflicts / failed CI / changes requested wait on the author', () => {
  assert.equal(sig({ isDraft: true }).waiting, 'מחבר ה-PR')
  assert.equal(sig({ mergeable: 'CONFLICTING' }).waiting, 'מחבר ה-PR')
  assert.equal(sig(ci('FAILURE')).waiting, 'מחבר ה-PR')
  assert.equal(sig({ reviewDecision: 'CHANGES_REQUESTED' }).waiting, 'מחבר ה-PR')
})

test('waiting-on: no approval yet = reviewer; approved + CI passed + no conflicts = maintainer; CI still running = nobody (not written)', () => {
  assert.equal(sig({ reviewDecision: 'REVIEW_REQUIRED', latestReviews: { nodes: [] } }).waiting, 'סוקר')
  assert.equal(sig({ reviewDecision: null, latestReviews: { nodes: [] } }).waiting, 'סוקר')
  assert.equal(sig().waiting, 'מתחזק')
  assert.equal(sig(ci('PENDING')).waiting, null)
  assert.equal(sig(ci(null)).waiting, 'מתחזק', 'approved but no checks ran: a maintainer has to approve the workflow run')
  assert.equal(sig({ mergeStateStatus: 'BEHIND' }).waiting, 'מחבר ה-PR', 'branch behind base: the author updates it')
  assert.equal(sig({ mergeStateStatus: 'BLOCKED' }).waiting, 'החלטה', 'approved and green but GitHub does not say CLEAN: a human decision, never a merge candidate')
  assert.equal(sig({ baseRef: { name: 'dev', branchProtectionRule: null } }).waiting, 'החלטה', 'no visible branch protection: a human decision')
})

test('merge-ready is never inferred from green CI alone (06 §17)', () => {
  assert.equal(sig().mergeReady, true)
  const greenButUnreviewed = sig({ reviewDecision: 'REVIEW_REQUIRED', latestReviews: { nodes: [] } })
  assert.equal(greenButUnreviewed.ci, 'עבר')
  assert.equal(greenButUnreviewed.mergeReady, false)
  assert.equal(sig({ reviewDecision: null, latestReviews: { nodes: [] } }).mergeReady, false, 'no review requirement and no approval: not ready')
  assert.equal(sig({ mergeable: 'CONFLICTING' }).mergeReady, false)
  assert.equal(sig({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }).mergeReady, false)
  assert.equal(sig({ mergeStateStatus: 'BLOCKED' }).mergeReady, false, 'branch protection not satisfied')
  assert.equal(sig({ mergeStateStatus: 'BEHIND' }).mergeReady, false)
  assert.equal(sig({ isDraft: true }).mergeReady, false)
  assert.equal(sig(ci(null)).mergeReady, false, 'no checks ran: unknown test status is not ready')
  assert.equal(sig({ baseRef: { name: 'dev', branchProtectionRule: null } }).mergeReady, false, 'no visible branch protection: not enough information')
  assert.equal(sig({ baseRef: null }).mergeReady, false)
})

test('mergeReadiness explains the blockers (for the UI and the coverage report)', () => {
  const r = mergeReadiness(sig({ mergeable: 'CONFLICTING', reviewDecision: 'REVIEW_REQUIRED', ...ci('FAILURE') }))
  assert.equal(r.ready, false)
  assert.deepEqual(r.blockers.sort(), ['ci_not_passed', 'conflicts', 'not_approved'].sort())
})

test('linked issues are written as short repo#number text, same-org short names', () => {
  assert.equal(linkedIssuesText({ nodes: [{ number: 12, repository: { nameWithOwner: 'Otzaria/otzaria' } }, { number: 5, repository: { nameWithOwner: 'Otzaria/otzaria-library' } }, { number: 9, repository: { nameWithOwner: 'Someone/else' } }] }, 'Otzaria'), 'otzaria#12, otzaria-library#5, Someone/else#9')
  assert.equal(linkedIssuesText({ nodes: [] }, 'Otzaria'), null)
})

test('the signals query is a read-only query; mutations/subscriptions are refused by the guard', () => {
  assert.doesNotThrow(() => assertQueryOnly(PR_SIGNALS_QUERY))
  assert.throws(() => assertQueryOnly('mutation { x }'), /not a read-only query/)
  assert.throws(() => assertQueryOnly('query { a } mutation { b }'), /not a read-only query/)
  assert.throws(() => assertQueryOnly('subscription { a }'), /not a read-only query/)
})
