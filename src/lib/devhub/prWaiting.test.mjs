/**
 * על מי מחכה PR (prWaiting.js). חמש הבדיקות הראשונות מועברות מסקר הארגון (scripts/38-pr-waiting.test.mjs);
 * הנוספות — שורת התצוגה וההקבצה לפי מתחזק. הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classify, toPrRow, groupByMaintainer, countWaiting } from './prWaiting.js'

const pr = (o = {}, checks = [{ __typename: 'CheckRun', name: 'Analyze', conclusion: 'SUCCESS', status: 'COMPLETED' }]) => ({
  author: { login: 'dev1', __typename: 'User' }, headRefName: 'fix/x', isDraft: false, reviewDecision: null, mergeable: 'MERGEABLE',
  reviewRequests: { nodes: [] }, commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: checks } } } }] }, ...o,
})

test('"CI result" שדולג לעולם אינו מוכן למיזוג (בדיקה חובה ריקה)', () => {
  const r = classify(pr({}, [{ __typename: 'CheckRun', name: 'Analyze', conclusion: 'SUCCESS', status: 'COMPLETED' }, { __typename: 'CheckRun', name: 'CI result', conclusion: 'SKIPPED', status: 'COMPLETED' }]))
  assert.equal(r.ciDidNotRun, true)
  assert.equal(r.waitingOn, 'maintainer')
  assert.match(r.reasons.at(-1), /run-ci/)
})
test('ירוק, ניתן למזג, בלי חובת סקירה → מוכן למיזוג', () => assert.equal(classify(pr()).waitingOn, 'ready-to-merge'))
test('בדיקה שנכשלה → הכותב, עם שם הבדיקה', () => {
  const r = classify(pr({}, [{ __typename: 'CheckRun', name: 'Test (Windows)', conclusion: 'FAILURE', status: 'COMPLETED' }]))
  assert.equal(r.waitingOn, 'author'); assert.match(r.reasons[0], /Test \(Windows\)/)
})
test('התבקשו שינויים, טיוטה והתנגשות — ממתינים לכותב', () => {
  assert.equal(classify(pr({ reviewDecision: 'CHANGES_REQUESTED' })).waitingOn, 'author')
  assert.equal(classify(pr({ isDraft: true })).waitingOn, 'author')
  assert.equal(classify(pr({ mergeable: 'CONFLICTING' })).waitingOn, 'author')
})
test('PR אוטומטי מזוהה לפי בוט או תחילית ענף של סוכן', () => {
  assert.equal(classify(pr({ author: { login: 'otzaria-bot', __typename: 'Bot' } })).automated, true)
  assert.equal(classify(pr({ headRefName: 'codex/fix-thing' })).automated, true)
  assert.equal(classify(pr()).automated, false)
})

test('בדיקות רצות → ci; בלי בדיקות כלל → אין "מוכן למיזוג" גם עם אישור', () => {
  assert.equal(classify(pr({}, [{ __typename: 'CheckRun', name: 'Build', status: 'IN_PROGRESS', conclusion: null }])).waitingOn, 'ci')
  const none = classify(pr({}, []))
  assert.equal(none.ci, 'none')
  assert.equal(none.waitingOn, 'maintainer')
  assert.equal(classify(pr({ reviewDecision: 'APPROVED' }, [])).waitingOn, 'maintainer')
})

test('toPrRow: PR מוערם (בסיס = ענף של PR פתוח אחר), גיל ובטלה בימים, סוקרים בלי הכותב', () => {
  const now = Date.parse('2026-11-29T00:00:00Z')
  const row = toPrRow({
    ...pr({ number: 12, title: 't', url: 'https://github.com/Otzaria/otzaria/pull/12', baseRefName: 'feat/base', createdAt: '2026-11-19T00:00:00Z',
      repository: { name: 'otzaria' }, labels: { nodes: [{ name: 'run-ci' }] },
      latestReviews: { nodes: [{ author: { login: 'dev1' }, state: 'COMMENTED' }, { author: { login: 'rev' }, state: 'APPROVED' }] },
      closingIssuesReferences: { nodes: [{ number: 5, repository: { name: 'otzaria' } }] } }),
    commits: { nodes: [{ commit: { committedDate: '2026-11-26T00:00:00Z', statusCheckRollup: null } }] },
  }, { defaultBranch: 'dev', heads: new Map([['otzaria:feat/base', 11]]), now })
  assert.equal(row.repo, 'otzaria')
  assert.equal(row.stackedOn, 11)
  assert.equal(row.nonDefaultBase, true)
  assert.equal(row.ageDays, 10)
  assert.equal(row.idleDays, 3)
  assert.deepEqual(row.reviewers, [{ login: 'rev', state: 'APPROVED' }])
  assert.deepEqual(row.closes, [{ number: 5, repo: 'otzaria' }])
  assert.deepEqual(row.labels, ['run-ci'])
})

test('groupByMaintainer: סוקר מבוקש קודם; אחרת מתחזקים משוערים (לא מאושר); אחרת "לא ידוע"; בלי אוטומטיים ובלי ממתינים לכותב', () => {
  const rows = [
    { repo: 'a', number: 1, automated: false, waitingOn: 'maintainer', reviewRequested: ['rev1'] },
    { repo: 'a', number: 2, automated: false, waitingOn: 'ready-to-merge', reviewRequested: [] },
    { repo: 'b', number: 3, automated: false, waitingOn: 'maintainer', reviewRequested: [] },
    { repo: 'a', number: 4, automated: true, waitingOn: 'maintainer', reviewRequested: [] },
    { repo: 'a', number: 5, automated: false, waitingOn: 'author', reviewRequested: [] },
  ]
  const groups = groupByMaintainer(rows, { a: ['m1'] })
  const find = (m, u) => groups.find((g) => g.maintainer === m && g.unconfirmed === u)
  assert.deepEqual(find('rev1', false).rows.map((r) => r.number), [1])
  assert.deepEqual(find('m1', true).rows.map((r) => r.number), [2])
  assert.deepEqual(find(null, false).rows.map((r) => r.number), [3])
  assert.equal(groups.length, 3)
  assert.deepEqual(countWaiting(rows), { author: 1, maintainer: 2, 'ready-to-merge': 1, ci: 0 })
})


test('approval does not bypass skipped CI or unknown mergeability', () => {
  assert.equal(classify(pr({ reviewDecision: 'APPROVED', mergeable: 'UNKNOWN' })).waitingOn, 'maintainer')
  assert.equal(classify(pr({ reviewDecision: 'APPROVED' })).waitingOn, 'ready-to-merge')
  const skipped = [{ name: 'CI result', status: 'COMPLETED', conclusion: 'SKIPPED' }]
  assert.equal(classify(pr({ reviewDecision: 'APPROVED' }, skipped)).waitingOn, 'maintainer')
})

test('checks beyond the fetched page cannot produce a false ready-to-merge result', () => {
  for (const [state, ci, waitingOn] of [['FAILURE', 'failing', 'author'], ['PENDING', 'pending', 'ci'], ['SUCCESS', 'unknown', 'maintainer']]) {
    const input = pr({ reviewDecision: 'APPROVED' })
    const roll = input.commits.nodes[0].commit.statusCheckRollup
    roll.state = state
    roll.contexts.pageInfo = { hasNextPage: true }
    const actual = classify(input)
    assert.equal(actual.ci, ci)
    assert.equal(actual.waitingOn, waitingOn)
  }
})
