/**
 * פרטי פריט בטעינה עצלה לחלונית הפרטים (§27): תוכן, תגובות, משימות משנה, תלויות, PR מקושרים, היסטוריית פעילות.
 * נטען רק כשפותחים את החלונית, פריט אחד בכל פעם — הרשימה עצמה נושאת שורות קלות בלבד.
 *
 * - ההרשאה לפני השאילתה: מאגר שהצופה לא רשאי לראות → null, בלי פנייה ל-GitHub, באותה תוצאה כמו מאגר שלא קיים.
 * - כל הפניה לפריט אחר (תלות, PR, איסו, התייחסות בהיסטוריה) נבדקת מול ההרשאה, ומוסרת אם היא במאגר שלא נראה.
 * - הגוף והתגובות חוזרים כטקסט גולמי וחתוכים (DETAILS_LIMITS); הרכיב מציג אותם כטקסט בלבד, לעולם לא כ-HTML.
 * - "דיווח מקורי", לוגים ואבחון אינם כאן: reportLink נשאר null עד שמסלול מבוסס הרשאת מנהל/מתחזק יחבר אותם.
 */
import { REPO_NAME_RE } from './repoScope.js'

export const DETAILS_LIMITS = Object.freeze({ body: 20000, comment: 4000 })

const TIMELINE = `timelineItems(first:50,itemTypes:[LABELED_EVENT,UNLABELED_EVENT,ASSIGNED_EVENT,UNASSIGNED_EVENT,MILESTONED_EVENT,DEMILESTONED_EVENT,CLOSED_EVENT,REOPENED_EVENT,CROSS_REFERENCED_EVENT,RENAMED_TITLE_EVENT]){nodes{__typename
 ... on LabeledEvent{createdAt actor{login} label{name}}
 ... on UnlabeledEvent{createdAt actor{login} label{name}}
 ... on AssignedEvent{createdAt actor{login} assignee{... on User{login}}}
 ... on UnassignedEvent{createdAt actor{login} assignee{... on User{login}}}
 ... on MilestonedEvent{createdAt actor{login} milestoneTitle}
 ... on DemilestonedEvent{createdAt actor{login} milestoneTitle}
 ... on ClosedEvent{createdAt actor{login}}
 ... on ReopenedEvent{createdAt actor{login}}
 ... on RenamedTitleEvent{createdAt actor{login} previousTitle currentTitle}
 ... on CrossReferencedEvent{createdAt actor{login} source{... on Issue{number repository{name owner{login}}} ... on PullRequest{number repository{name owner{login}}}}}}}`
const PR_TIMELINE = `timelineItems(first:50,itemTypes:[LABELED_EVENT,UNLABELED_EVENT,ASSIGNED_EVENT,UNASSIGNED_EVENT,MILESTONED_EVENT,DEMILESTONED_EVENT,CLOSED_EVENT,REOPENED_EVENT,MERGED_EVENT,READY_FOR_REVIEW_EVENT,CONVERT_TO_DRAFT_EVENT,REVIEW_REQUESTED_EVENT,RENAMED_TITLE_EVENT]){nodes{__typename
 ... on LabeledEvent{createdAt actor{login} label{name}}
 ... on UnlabeledEvent{createdAt actor{login} label{name}}
 ... on AssignedEvent{createdAt actor{login} assignee{... on User{login}}}
 ... on UnassignedEvent{createdAt actor{login} assignee{... on User{login}}}
 ... on MilestonedEvent{createdAt actor{login} milestoneTitle}
 ... on DemilestonedEvent{createdAt actor{login} milestoneTitle}
 ... on ClosedEvent{createdAt actor{login}}
 ... on ReopenedEvent{createdAt actor{login}}
 ... on MergedEvent{createdAt actor{login}}
 ... on ReadyForReviewEvent{createdAt actor{login}}
 ... on ConvertToDraftEvent{createdAt actor{login}}
 ... on ReviewRequestedEvent{createdAt actor{login} requestedReviewer{... on User{login}}}
 ... on RenamedTitleEvent{createdAt actor{login} previousTitle currentTitle}}}`
const COMMENTS = 'comments(first:30){totalCount nodes{id createdAt author{login} body}}'

const ISSUE_QUERY = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){issue(number:$number){
 id number title url state stateReason body createdAt updatedAt closedAt author{login}
 ${COMMENTS}
 subIssues(first:30){totalCount pageInfo{hasNextPage} nodes{number title state repository{name owner{login}}}}
 blockedBy(first:20){nodes{number title state repository{name owner{login}}}}
 closedByPullRequestsReferences(first:10,includeClosedPrs:true){nodes{number title state merged isDraft repository{name owner{login}}}}
 ${TIMELINE}}}}`

const PR_QUERY = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){
 id number title url state merged body createdAt updatedAt closedAt mergedAt author{login}
 ${COMMENTS}
 closingIssuesReferences(first:10){nodes{number title state repository{name owner{login}}}}
 latestReviews(first:10){nodes{author{login} state submittedAt}}
 ${PR_TIMELINE}}}}`

/** סוג, שם מאגר ומספר תקינים (נכנסים לשאילתה ולנתיב) */
export function isValidDetailsRequest({ kind, repo, number }) {
  return (kind === 'issue' || kind === 'pr') && typeof repo === 'string' && REPO_NAME_RE.test(repo) && /^[1-9]\d{0,6}$/.test(String(number))
}

const lower = (s) => String(s || '').toLowerCase()
function clip(text, max) {
  const s = typeof text === 'string' ? text : ''
  if (s.length <= max) return { text: s, truncated: false }
  const cut = /[\ud800-\udbff]/.test(s[max - 1]) ? max - 1 : max
  return { text: s.slice(0, cut), truncated: true }
}

function activityOf(node, seesRepo) {
  const base = { at: node.createdAt, actor: node.actor?.login ?? null }
  switch (node.__typename) {
    case 'LabeledEvent': return { type: 'labeled', ...base, detail: { label: node.label?.name ?? '' } }
    case 'UnlabeledEvent': return { type: 'unlabeled', ...base, detail: { label: node.label?.name ?? '' } }
    case 'AssignedEvent': return { type: 'assigned', ...base, detail: { assignee: node.assignee?.login ?? null } }
    case 'UnassignedEvent': return { type: 'unassigned', ...base, detail: { assignee: node.assignee?.login ?? null } }
    case 'MilestonedEvent': return { type: 'milestoned', ...base, detail: { milestone: node.milestoneTitle ?? '' } }
    case 'DemilestonedEvent': return { type: 'demilestoned', ...base, detail: { milestone: node.milestoneTitle ?? '' } }
    case 'ClosedEvent': return { type: 'closed', ...base }
    case 'ReopenedEvent': return { type: 'reopened', ...base }
    case 'MergedEvent': return { type: 'merged', ...base }
    case 'ReadyForReviewEvent': return { type: 'readyForReview', ...base }
    case 'ConvertToDraftEvent': return { type: 'convertedToDraft', ...base }
    case 'ReviewRequestedEvent': return { type: 'reviewRequested', ...base, detail: { reviewer: node.requestedReviewer?.login ?? null } }
    case 'RenamedTitleEvent': return { type: 'renamed', ...base, detail: { from: node.previousTitle ?? '', to: node.currentTitle ?? '' } }
    case 'CrossReferencedEvent': {
      const s = node.source
      if (!s?.number || !s.repository?.name || !seesRepo(s.repository)) return null
      return { type: 'crossReferenced', ...base, detail: { ref: `${s.repository.name}#${s.number}` } }
    }
    default: return null
  }
}

/**
 * @param {{ github: {graphql: Function}, access: {canSee: (repo: string) => Promise<boolean>}, org: string,
 *   kind: 'issue'|'pr', repo: string, number: number|string }} opts
 * @returns {Promise<object|null>}  null — אין הרשאה, או שהפריט לא קיים
 */
export async function fetchItemDetails({ github, access, org, kind, repo, number }) {
  if (!(await access.canSee(repo))) return null
  const isPr = kind === 'pr'
  const data = await github.graphql(isPr ? PR_QUERY : ISSUE_QUERY, { owner: org, name: repo, number: Number(number) })
  const node = data?.repository?.[isPr ? 'pullRequest' : 'issue']
  if (!node) return null

  // הרשאה לכל מאגר שמוזכר בהפניות (פעם אחת לכל מאגר)
  const ownRepo = (r) => r?.name && lower(r.owner?.login) === lower(org)
  const refRepos = new Set()
  const collect = (conn) => (conn?.nodes || []).forEach((n) => ownRepo(n?.repository) && refRepos.add(n.repository.name))
  collect(node.subIssues); collect(node.blockedBy); collect(node.closedByPullRequestsReferences); collect(node.closingIssuesReferences)
  ;(node.timelineItems?.nodes || []).forEach((n) => ownRepo(n?.source?.repository) && refRepos.add(n.source.repository.name))
  const allowed = new Map(await Promise.all([...refRepos].map(async (r) => [lower(r), await access.canSee(r)])))
  const seesRepo = (r) => ownRepo(r) && allowed.get(lower(r.name)) === true
  const refs = (conn, map) => (conn?.nodes || []).filter((n) => n && seesRepo(n.repository)).map(map)
  const stateOf = (s) => (lower(s) === 'open' ? 'open' : 'closed')
  const keyOf = (n) => `${n.repository.name}#${n.number}`

  const body = clip(node.body, DETAILS_LIMITS.body)
  const comments = (node.comments?.nodes || []).filter(Boolean).map((c) => {
    const text = clip(c.body, DETAILS_LIMITS.comment)
    return { id: c.id, author: c.author?.login ?? null, createdAt: c.createdAt, body: text.text, truncated: text.truncated }
  })
  const details = {
    key: `${repo}#${node.number}`,
    kind: isPr ? 'pr' : 'issue',
    nodeId: node.id,
    title: node.title,
    url: node.url,
    state: lower(node.state) === 'open' ? 'open' : 'closed',
    stateReason: node.stateReason ? lower(node.stateReason) : null,
    author: node.author?.login ?? null,
    createdAt: node.createdAt,
    updatedAt: node.updatedAt,
    closedAt: node.mergedAt || node.closedAt || null,
    body: body.text,
    bodyTruncated: body.truncated,
    comments,
    commentsTotal: node.comments?.totalCount ?? comments.length,
    activity: (node.timelineItems?.nodes || []).filter(Boolean).map((n) => activityOf(n, seesRepo)).filter(Boolean),
    reportLink: null,
  }
  if (isPr) {
    return {
      ...details,
      merged: Boolean(node.merged),
      closingIssues: refs(node.closingIssuesReferences, (n) => ({ key: keyOf(n), title: n.title, state: stateOf(n.state) })),
      reviews: (node.latestReviews?.nodes || []).filter((r) => r?.author?.login).map((r) => ({ author: r.author.login, state: r.state })),
    }
  }
  return {
    ...details,
    subIssues: refs(node.subIssues, (n) => ({ key: keyOf(n), title: n.title, state: stateOf(n.state) })),
    // פריט במאגר שהצופה לא רואה אינו נספר (כמו שאינו מוצג)
    // רק 30 הצמתים הראשונים נקראים: כשיש עוד עמוד אי אפשר לדעת כמה מהשאר נסתרים מהצופה, ולכן מוצג "N+" ולא סכום מנופח
    subIssuesTotal: node.subIssues?.pageInfo?.hasNextPage
      ? `${(node.subIssues?.nodes || []).filter((n) => n && seesRepo(n.repository)).length}+`
      : Math.max(0, (node.subIssues?.totalCount ?? 0) - (node.subIssues?.nodes || []).filter((n) => n && !seesRepo(n.repository)).length),
    blockedBy: refs(node.blockedBy, (n) => ({ key: keyOf(n), title: n.title, state: stateOf(n.state) })),
    linkedPrs: refs(node.closedByPullRequestsReferences, (n) => ({ key: keyOf(n), title: n.title, state: stateOf(n.state), merged: Boolean(n.merged), draft: Boolean(n.isDraft) })),
  }
}
