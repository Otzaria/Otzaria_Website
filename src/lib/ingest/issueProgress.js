// Fresh, complete facts for the existing status engine. The ingest queue remains
// the single writer for board automation, with the same leases and quotas.
import { computeIssueStatus } from '../devhub/automation/issueStatus.js'
import { OPT_OUT_LABELS } from '../devhub/automation/rules.js'

export const ISSUE_PROGRESS_QUERY = `query($owner:String!,$name:String!,$number:Int!){
 repository(owner:$owner,name:$name){issue(number:$number){
 id state
 assignees(first:100){pageInfo{hasNextPage} nodes{login}}
 labels(first:100){pageInfo{hasNextPage} nodes{name}}
 closedByPullRequestsReferences(first:30,includeClosedPrs:true){pageInfo{hasNextPage} nodes{state merged isDraft mergedAt number repository{nameWithOwner}}}
 subIssues(first:30){pageInfo{hasNextPage} totalCount nodes{state}}
 blockedBy(first:30){pageInfo{hasNextPage} nodes{state number repository{nameWithOwner}}}
 timelineItems(last:1,itemTypes:[REOPENED_EVENT]){nodes{... on ReopenedEvent{createdAt}}}
 projectItems(first:100){pageInfo{hasNextPage} nodes{id project{number owner{... on Organization{login}}} status:fieldValueByName(name:"Status"){... on ProjectV2ItemFieldSingleSelectValue{name}}}}
 }} rateLimit{remaining resetAt}}`

export function issueProgressFromNode(node, item, { org, number }) {
  if (node?.id !== item.nodeId || node?.state !== 'OPEN' || !node.timelineItems || !Array.isArray(node.timelineItems.nodes)) return null
  const lists = ['assignees', 'labels', 'closedByPullRequestsReferences', 'subIssues', 'blockedBy', 'projectItems']
  if (lists.some((k) => !Array.isArray(node[k]?.nodes) || node[k].pageInfo?.hasNextPage !== false || node[k].nodes.some((n) => !n))) return null
  const board = node.projectItems.nodes.filter((p) => p.project?.number === number && p.project.owner?.login?.toLowerCase() === org.toLowerCase())
  if (board.length > 1) return null
  const labels = node.labels.nodes.map((l) => String(l.name).toLowerCase())
  if (labels.some((l) => OPT_OUT_LABELS.includes(l))) return null
  const current = board[0]?.status?.name ?? null
  // No invented native statuses, release evidence or PR stage. A ready open
  // PR is sufficient evidence for review; a merged PR is not issue closure.
  const result = computeIssueStatus({
    key: item.key, nodeId: item.nodeId, state: 'open',
    assignees: node.assignees.nodes.map((a) => a.login),
    triaged: labels.includes('triaged') || current === 'מוכן לטיפול',
    awaitingInfo: labels.some((l) => ['needs-info', 'needs information', 'needs info', 'ממתין למידע'].includes(l)),
    current: { projectStatus: current, nativeStatus: null }, capabilities: { nativeStatuses: false },
    reopenedAt: node.timelineItems.nodes[0]?.createdAt,
    prs: node.closedByPullRequestsReferences.nodes.map((p) => ({ key: p.repository?.nameWithOwner + '#' + p.number, state: p.state === 'OPEN' ? 'open' : 'closed', merged: p.merged, mergedAt: p.mergedAt, draft: p.isDraft })),
    subIssues: { total: node.subIssues.totalCount, completed: node.subIssues.nodes.filter((s) => s.state === 'CLOSED').length },
    blockedBy: node.blockedBy.nodes.map((b) => ({ key: b.repository?.nameWithOwner + '#' + b.number, state: b.state === 'OPEN' ? 'open' : 'closed' })),
  })
  if (!result.project || result.project === 'הושלם') return null
  return { desired: result.project, current, onBoard: board.length === 1, itemId: board[0]?.id ?? null }
}
