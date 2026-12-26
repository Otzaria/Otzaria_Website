/**
 * עובדות PR לחישוב שלב הטיפול (prStage.js): שאילתת GraphQL אחת והמרה טהורה מהצומת שחזר. קריאה בלבד.
 *
 * ה-CI נקרא מהקומיט האחרון ב-PR (commits(last:1)) ונושא את ה-oid שלו; ההשוואה ל-headRefOid היא שמבטיחה שלא נסמכים
 * על סטטוס שהתאים לקומיט קודם. כללי ההגנה נקראים מ-branchProtectionRule של ענף הבסיס. Rulesets אינם נחשפים בשדה הזה:
 * כשאין כלל הגנה — protection.known:false, והמנוע לא יסמן "מועמד למיזוג" אלא אם הקורא סיפק protection מאומת
 * (opts.protection) או שהמדיניות מתירה זאת במפורש.
 */
export const PR_FACTS_FIELDS = `id number state merged isDraft mergedAt closedAt headRefOid baseRefOid baseRefName headRefName
 mergeable mergeStateStatus isInMergeQueue reviewDecision author{login} repository{name owner{login}}
 labels(first:30){nodes{name}}
 reviewThreads(first:100){pageInfo{hasNextPage} nodes{isResolved}}
 latestOpinionatedReviews(first:30){nodes{state author{login} commit{oid}}}
 closingIssuesReferences(first:10){nodes{number repository{name owner{login}}}}
 baseRef{branchProtectionRule{requiresApprovingReviews requiredApprovingReviewCount requiredStatusCheckContexts requiresStrictStatusChecks dismissesStaleReviews}}
 commits(last:1){nodes{commit{oid statusCheckRollup{state contexts(first:100){pageInfo{hasNextPage} nodes{__typename ... on CheckRun{name conclusion status} ... on StatusContext{context state}}}}}}}`

const FAILED = new Set(['FAILURE', 'TIMED_OUT', 'CANCELLED', 'STARTUP_FAILURE', 'ERROR', 'ACTION_REQUIRED'])
const lower = (s) => String(s || '').toLowerCase()

/** מצב כל בדיקה לפי שמה: success / failure / pending / skipped */
function checkStatuses(contexts) {
  const out = {}
  for (const c of contexts) {
    const name = c.name || c.context
    if (!name) continue
    if (c.__typename === 'StatusContext' || c.context) {
      out[name] = c.state === 'SUCCESS' ? 'success' : FAILED.has(c.state) ? 'failure' : 'pending'
    } else if (c.status && c.status !== 'COMPLETED') out[name] = 'pending'
    else if (FAILED.has(c.conclusion)) out[name] = 'failure'
    else if (c.conclusion === 'SKIPPED') out[name] = 'skipped'
    else if (c.conclusion === 'SUCCESS' || c.conclusion === 'NEUTRAL') out[name] = 'success'
    else out[name] = 'pending'
  }
  return out
}

/**
 * @param {object} node  צורת PR_FACTS_FIELDS
 * @param {{ protection?: object|null, dependsOn?: {key:string, merged:boolean}[] }} [opts]  protection מאומת מבחוץ (למשל מ-Rulesets)
 */
export function prFactsFromNode(node, opts = {}) {
  const repo = node.repository?.name
  const commit = node.commits?.nodes?.[0]?.commit
  const roll = commit?.statusCheckRollup
  const contexts = roll?.contexts?.nodes || []
  const checks = checkStatuses(contexts)
  const values = Object.values(checks)
  const truncated = Boolean(roll?.contexts?.pageInfo?.hasNextPage)
  const failing = values.includes('failure') || FAILED.has(roll?.state)
  const pending = values.includes('pending') || roll?.state === 'PENDING' || roll?.state === 'EXPECTED'
  const ciState = !roll ? 'none' : failing ? 'failing' : pending ? 'pending' : truncated ? 'unknown' : !contexts.length ? 'none' : 'passing'
  const rule = node.baseRef?.branchProtectionRule
  const reviews = node.latestOpinionatedReviews?.nodes || []
  const threadNodes = node.reviewThreads?.nodes || []
  const unresolved = threadNodes.filter((t) => t && !t.isResolved).length
  const state = lower(node.state) === 'open' ? 'open' : 'closed'
  const protection = opts.protection ?? (rule
    ? { known: true, requiredChecks: rule.requiredStatusCheckContexts || [], strict: Boolean(rule.requiresStrictStatusChecks), dismissStale: Boolean(rule.dismissesStaleReviews), requiredApprovals: rule.requiresApprovingReviews ? rule.requiredApprovingReviewCount || 1 : 0 }
    : { known: false, requiredChecks: [], strict: false, dismissStale: false, requiredApprovals: 0 })
  return {
    key: `${repo}#${node.number}`,
    nodeId: node.id,
    state,
    merged: Boolean(node.merged) || lower(node.state) === 'merged',
    mergedAt: node.mergedAt ?? null,
    draft: Boolean(node.isDraft),
    author: node.author?.login ?? null,
    headSha: node.headRefOid ?? null,
    baseSha: node.baseRefOid ?? null,
    labels: (node.labels?.nodes || []).map((l) => l?.name).filter(Boolean),
    mergeable: node.mergeable ?? 'UNKNOWN',
    mergeStateStatus: node.mergeStateStatus ?? 'UNKNOWN',
    mergeQueue: { queued: Boolean(node.isInMergeQueue) },
    ci: { sha: commit?.oid ?? null, state: ciState, checks, didNotRun: checks['CI result'] === 'skipped' },
    reviews: {
      decision: node.reviewDecision ?? null,
      approvals: reviews.filter((r) => r?.state === 'APPROVED' && r.author?.login).map((r) => ({ login: r.author.login, sha: r.commit?.oid ?? null })),
      changesRequestedBy: reviews.filter((r) => r?.state === 'CHANGES_REQUESTED' && r.author?.login).map((r) => r.author.login),
    },
    // יותר מדף אחד של שרשורים: אם כבר נמצא לא-פתור — הספירה חלקית אך חוסמת; אחרת "לא ידוע"
    threads: { unresolved: node.reviewThreads?.pageInfo?.hasNextPage && unresolved === 0 ? null : unresolved },
    protection,
    dependsOn: opts.dependsOn || [],
    closes: (node.closingIssuesReferences?.nodes || []).filter((r) => r?.repository?.name).map((r) => `${r.repository.name}#${r.number}`),
  }
}
