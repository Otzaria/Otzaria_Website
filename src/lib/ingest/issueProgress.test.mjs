import test from 'node:test'
import assert from 'node:assert/strict'
import { issueProgressFromNode } from './issueProgress.js'
const conn = (nodes) => ({ nodes, pageInfo: { hasNextPage: false } })
const item = { nodeId: 'I_1', key: 'demo#1' }
const node = {
 id: 'I_1', state: 'OPEN', assignees: conn([]), labels: conn([]),
 closedByPullRequestsReferences: conn([]), subIssues: { ...conn([]), totalCount: 0 }, blockedBy: conn([]),
 timelineItems: { nodes: [] },
 projectItems: conn([{ project: { number: 2, owner: { login: 'Otzaria' } }, status: { name: 'ממתין לסיווג' } }]),
}
const run = (input) => issueProgressFromNode(input, item, { org: 'Otzaria', number: 2 })
test('fresh linked PR evidence progresses to review and never closes an issue', () => {
  const pr = { state: 'OPEN', merged: false, isDraft: false, number: 7, repository: { nameWithOwner: 'Otzaria/demo' } }
  assert.equal(run({ ...node, closedByPullRequestsReferences: conn([pr]) }).desired, 'בסקירה')
  assert.equal(run({ ...node, closedByPullRequestsReferences: conn([{ ...pr, isDraft: true }]) }).desired, 'בעבודה')
  assert.equal(run({ ...node, closedByPullRequestsReferences: conn([{ ...pr, state: 'MERGED', merged: true }]) }).desired, 'בסקירה')
})
test('missing or partial evidence, opted out and closed issues produce no automatic status', () => {
  for (const input of [
    { ...node, id: 'I_other' }, { ...node, state: 'CLOSED' }, { ...node, subIssues: null },
    { ...node, labels: conn([{ name: 'manual' }]) },
    { ...node, blockedBy: { nodes: [], pageInfo: { hasNextPage: true } } },
  ]) assert.equal(run(input), null)
})
