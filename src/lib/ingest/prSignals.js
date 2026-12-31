/**
 * שדות ה-PR שהשירות כותב ללוח ה-PRs: CI, סקירה, התנגשויות, מבקשי סקירה, מחבר/איסויים, ו"ממתין". טהור: מקבל צומת PR של GraphQL
 * (PR_SIGNALS_QUERY) ומחזיר שמות אפשרויות בעברית, בדיוק כפי שהם בהגדרת הלוח (project-config.pull-requests.json).
 *
 * כלל יסוד (06 §17, 50 §10): PR אינו "מוכן למיזוג" על סמך CI ירוק בלבד. מוכן = לא טיוטה, CI עבר (ויש בדיקות שרצו),
 * נדרשת ונתקבלה אישור (החלטת GitHub או אישור של חבר/בעלים/משתף פעולה), אין התנגשויות, ו-GitHub עצמו מדווח CLEAN
 * (כלומר הגנת הענף מתקיימת), ויש הגנת ענף גלויה. חסר מידע (mergeable UNKNOWN, אין בדיקות, אין כלל הגנה גלוי) = לא מוכן.
 * `mergeable: UNKNOWN` מחושב ב-GitHub באיחור; לא מנחשים, מסמנים `mergeabilityPending` כדי לשאול שוב בריצה הבאה.
 */

/** שאילתת קריאה בלבד. עד 50 PRs לעמוד; עלות ~1-2 נקודות GraphQL לעמוד. */
export const PR_NODE_FIELDS = `
  id number isDraft mergeable mergeStateStatus reviewDecision updatedAt
  author { login }
  reviewRequests(first: 20) { nodes { requestedReviewer { __typename ... on User { login } ... on Team { slug } } } }
  latestReviews(first: 30) { nodes { state authorAssociation author { login } } }
  commits(last: 1) { nodes { commit { oid statusCheckRollup { state contexts(first: 1) { totalCount } } } } }
  closingIssuesReferences(first: 10) { nodes { number repository { nameWithOwner } } }
  baseRef { name branchProtectionRule { requiresApprovingReviews requiresStatusChecks } }
`
export const PR_SIGNALS_QUERY = `query($owner: String!, $name: String!, $after: String) {
  rateLimit { cost remaining resetAt }
  repository(owner: $owner, name: $name) {
    pullRequests(states: OPEN, first: 50, after: $after, orderBy: { field: CREATED_AT, direction: ASC }) {
      pageInfo { hasNextPage endCursor }
      nodes {${PR_NODE_FIELDS}}
    }
  }
}`
export const PR_SIGNALS_ONE_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  rateLimit { cost remaining resetAt }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {${PR_NODE_FIELDS}}
  }
}`

/** מוודא שמסמך GraphQL הוא שאילתה בלבד: אין mutation ואין subscription, ויש בדיוק פעולה אחת מסוג query. */
export function assertQueryOnly(doc) {
  const text = String(doc).replace(/#[^\n]*/g, '')
  const ops = [...text.matchAll(/(^|[\s}])(query|mutation|subscription)\b/g)].map((m) => m[2])
  if (!ops.length || ops.some((o) => o !== 'query') || ops.length !== 1) {
    const e = new Error('not a read-only query'); e.code = 'NOT_READ_ONLY'; throw e
  }
  return doc
}

const TRUSTED_ASSOCIATION = new Set(['OWNER', 'MEMBER', 'COLLABORATOR'])
const READY_MERGE_STATES = new Set(['CLEAN', 'HAS_HOOKS'])

function ciOf(node) {
  const commit = node.commits?.nodes?.[0]?.commit
  if (!commit) return 'לא ידוע'
  const roll = commit.statusCheckRollup
  if (!roll || roll.contexts?.totalCount === 0) return 'לא הופעל'
  switch (roll.state) {
    case 'SUCCESS': return 'עבר'
    case 'FAILURE': case 'ERROR': return 'נכשל'
    case 'PENDING': case 'EXPECTED': return 'רץ'
    default: return 'לא ידוע'
  }
}

function reviewOf(node) {
  switch (node.reviewDecision) {
    case 'CHANGES_REQUESTED': return 'נדרשו שינויים'
    case 'REVIEW_REQUIRED': return 'נדרשת סקירה'
    case 'APPROVED': return 'אושר'
    default: break
  }
  // אין החלטה מ-GitHub (אין כלל הגנה שדורש סקירה): נגזר מהסקירות האחרונות. רק אישור של גורם מהארגון נחשב.
  const reviews = node.latestReviews?.nodes ?? []
  if (reviews.some((r) => r?.state === 'CHANGES_REQUESTED')) return 'נדרשו שינויים'
  if (reviews.some((r) => r?.state === 'APPROVED' && TRUSTED_ASSOCIATION.has(r.authorAssociation))) return 'אושר'
  return 'אין דרישה'
}

function conflictsOf(node) {
  if (node.mergeable === 'CONFLICTING' || node.mergeStateStatus === 'DIRTY') return 'כן'
  if (node.mergeable === 'MERGEABLE') return 'לא'
  return 'לא ידוע'
}

export function reviewRequestsOf(node) {
  const out = []
  for (const n of node.reviewRequests?.nodes ?? []) {
    const r = n?.requestedReviewer
    if (!r) continue
    const v = r.__typename === 'Team' ? (r.slug ? `team:${r.slug}` : null) : r.login ?? null
    if (v && !out.includes(v)) out.push(v)
  }
  return out
}

/** שורת "איסויים" בלוח: repo#n, עם שם קצר לאיסו מהארגון עצמו. null אם אין. */
export function linkedIssuesText(refs, org) {
  const parts = (refs?.nodes ?? []).filter((n) => n?.number && n.repository?.nameWithOwner).map((n) => {
    const [owner, name] = n.repository.nameWithOwner.split('/')
    return `${owner.toLowerCase() === String(org).toLowerCase() ? name : n.repository.nameWithOwner}#${n.number}`
  })
  return parts.length ? parts.join(', ') : null
}

/** סיבות שבגללן PR אינו מוכן למיזוג (מערך ריק = מוכן). */
export function mergeReadiness(s) {
  const blockers = []
  if (s.draft) blockers.push('draft')
  if (s.ci !== 'עבר') blockers.push('ci_not_passed')
  if (s.review !== 'אושר') blockers.push('not_approved')
  if (s.conflicts !== 'לא') blockers.push('conflicts')
  if (!READY_MERGE_STATES.has(s.mergeState)) blockers.push('merge_state_not_clean')
  if (!s.hasBranchProtection) blockers.push('branch_protection_unknown')
  return { ready: blockers.length === 0, blockers }
}

function waitingOf({ draft, conflicts, ci, review, ready, mergeState }) {
  if (draft) return 'מחבר ה-PR'
  if (conflicts === 'כן' || ci === 'נכשל' || review === 'נדרשו שינויים') return 'מחבר ה-PR'
  if (review === 'נדרשת סקירה' || review === 'אין דרישה') return 'סוקר'
  if (review !== 'אושר') return null
  if (ci === 'לא הופעל') return 'מתחזק' // צריך מתחזק שיאשר הרצת בדיקות
  if (ci !== 'עבר' || conflicts !== 'לא') return null // בדיקות רצות או מידע חסר: לא כותבים ולא מנחשים
  if (ready) return 'מתחזק'
  if (mergeState === 'BEHIND') return 'מחבר ה-PR' // צריך לעדכן את הענף
  return 'החלטה' // אושר וירוק, אבל GitHub לא מדווח CLEAN או שאין הגנת ענף גלויה: החלטה אנושית, לא "מועמד למיזוג"
}

/**
 * @param {object} node צומת PullRequest מ-PR_SIGNALS_QUERY
 * @param {{org?: string}} [opts]
 */
export function derivePrSignals(node, { org = 'Otzaria' } = {}) {
  const draft = Boolean(node.isDraft)
  const ci = ciOf(node)
  const review = reviewOf(node)
  const conflicts = conflictsOf(node)
  const base = {
    draft, ci, review, conflicts,
    mergeState: node.mergeStateStatus ?? 'UNKNOWN',
    mergeabilityPending: conflicts === 'לא ידוע',
    hasBranchProtection: Boolean(node.baseRef?.branchProtectionRule),
    reviewRequests: reviewRequestsOf(node),
    linkedIssues: linkedIssuesText(node.closingIssuesReferences, org),
    author: node.author?.login ?? null,
    updatedAt: node.updatedAt ?? null,
  }
  const readiness = mergeReadiness(base)
  return { ...base, mergeReady: readiness.ready, mergeBlockers: readiness.blockers, waiting: waitingOf({ draft, conflicts, ci, review, ready: readiness.ready, mergeState: base.mergeState }) }
}
