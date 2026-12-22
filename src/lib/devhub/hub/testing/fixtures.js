/**
 * נתוני בדיקה למודולי מרכז העבודה: WorkItem מוכן, וצמתי GraphQL של issue ו-PR כפי ש-GitHub מחזיר. לבדיקות בלבד.
 */

/** WorkItem של issue עם ברירות מחדל סבירות; overrides דורס שדות */
export function makeIssue(overrides = {}) {
  const repo = overrides.repo ?? 'otzaria'
  const number = overrides.number ?? 1
  return {
    kind: 'issue', key: `${repo}#${number}`, nodeId: `I_${repo}_${number}`, repo, repoHe: repo,
    repoActive: true, repoFork: false, repoArchived: false, number, title: `issue ${number}`,
    url: `https://github.com/Otzaria/${repo}/issues/${number}`, state: 'open', stateReason: null, author: 'someone',
    source: 'human', sourceBasis: 'none', labels: [], labelKinds: {}, assignees: [], maintainers: [], issueType: null,
    priority: null, effort: null, area: null, areaSource: null, status: null, milestone: null, version: null,
    createdAt: '2026-11-01T10:00:00Z', updatedAt: '2026-11-10T10:00:00Z', closedAt: null, commentsCount: 0,
    waitingOn: 'maintainer', blocked: false, blockedBy: [], parent: null, subIssues: null, linkedPrs: [],
    closingIssues: [], reportLink: null, claim: null,
    ...overrides,
  }
}

/** WorkItem של PR */
export function makePr(overrides = {}) {
  const repo = overrides.repo ?? 'otzaria'
  const number = overrides.number ?? 100
  return makeIssue({
    kind: 'pr', number, repo, key: `${repo}#${number}`, nodeId: `PR_${repo}_${number}`, title: `pr ${number}`,
    url: `https://github.com/Otzaria/${repo}/pull/${number}`, draft: false, merged: false, ci: 'passing', reviewDecision: null,
    reviewers: [], requestedReviewers: [], mergeable: 'MERGEABLE', baseRef: 'dev', headRef: `feature-${number}`,
    stackedOn: null, readyToMerge: false, idleDays: 0, ...overrides,
  })
}

/** צומת issue כפי שמוחזר מ-GraphQL (לפי ISSUE_NODE_FIELDS) */
export function issueNode(overrides = {}) {
  return {
    id: 'I_node1', number: 7, title: 'באג בחיפוש', url: 'https://github.com/Otzaria/otzaria/issues/7', state: 'OPEN', stateReason: null,
    createdAt: '2026-10-01T08:00:00Z', updatedAt: '2026-11-20T08:00:00Z', closedAt: null,
    author: { login: 'reporter', __typename: 'User' }, repository: { name: 'otzaria' },
    labels: { nodes: [{ name: 'bug' }, { name: 'good first issue' }] }, assignees: { nodes: [{ login: 'dev-a' }] },
    milestone: { title: 'v1.10.0', dueOn: '2027-01-01T00:00:00Z', number: 4 }, comments: { totalCount: 3 }, issueType: { name: 'Bug' },
    projectItems: { nodes: [{ id: 'PVTI_1', project: { id: 'P', number: 2, owner: { login: 'Otzaria' } }, status: { name: 'בעבודה' }, area: { name: 'חיפוש' } }] },
    issueFieldValues: { nodes: [{ name: 'High', field: { id: 'F1', name: 'Priority' } }, { name: 'M', field: { id: 'F2', name: 'Effort' } }] },
    subIssuesSummary: { total: 0, completed: 0 }, parent: null, blockedBy: { nodes: [] }, closedByPullRequestsReferences: { nodes: [] },
    ...overrides,
  }
}

/** צומת PR כפי שמוחזר מ-GraphQL (PR_FIELDS + שדות מרכז העבודה) */
export function prNode(overrides = {}) {
  return {
    id: 'PR_node1', number: 55, title: 'תיקון חיפוש', url: 'https://github.com/Otzaria/otzaria/pull/55', state: 'OPEN', merged: false,
    isDraft: false, createdAt: '2026-11-01T08:00:00Z', updatedAt: '2026-11-25T08:00:00Z', closedAt: null, mergedAt: null,
    author: { login: 'dev-a', __typename: 'User' }, baseRefName: 'dev', headRefName: 'fix-search',
    repository: { name: 'otzaria', isPrivate: false }, mergeable: 'MERGEABLE', reviewDecision: 'APPROVED',
    reviewRequests: { nodes: [{ requestedReviewer: { login: 'dev-b' } }] },
    labels: { nodes: [{ name: 'bug' }] },
    closingIssuesReferences: { nodes: [{ number: 7, repository: { name: 'otzaria', owner: { login: 'Otzaria' } } }] },
    latestReviews: { nodes: [{ author: { login: 'dev-b' }, state: 'APPROVED' }] },
    commits: { nodes: [{ commit: { committedDate: '2026-11-24T08:00:00Z', statusCheckRollup: { state: 'SUCCESS', contexts: { pageInfo: { hasNextPage: false }, nodes: [{ __typename: 'CheckRun', name: 'build', conclusion: 'SUCCESS', status: 'COMPLETED' }] } } } }] },
    assignees: { nodes: [{ login: 'dev-a' }] }, milestone: null, comments: { totalCount: 2 },
    ...overrides,
  }
}
