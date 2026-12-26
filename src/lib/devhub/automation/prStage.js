/**
 * שלב הטיפול ב-PR (פונקציה טהורה): מחושב מהעובדות האמיתיות ומחושב מחדש בכל שינוי. אין כאן רשת.
 *
 * עיקרון מנחה: "מועמד למיזוג" הוא מצב שצריך להוכיח, לא ברירת מחדל. בדיקות ירוקות לבדן אינן מספיקות — נדרשים:
 *  - התוצאות שייכות ל-head SHA הנוכחי (לא לקומיט קודם) ולא ל-base ישן כשנדרש עדכון מול base;
 *  - כל הבדיקות הנדרשות (required checks) קיימות ועברו; בדיקה חסרה אינה "עברה";
 *  - אישור סקירה אחד לפחות (policy.minApprovals) שניתן על ה-head הנוכחי, לא ממחבר ה-PR, ולא בוטל;
 *  - אין בקשת שינויים, אין התנגשות, אין שרשורים לא-פתורים, אין תלות פתוחה, וכללי ההגנה ידועים.
 *  כל מה שלא ניתן לאמת — חוסם, ומוצג כסיבה בעברית.
 *
 * שלבי הטיפול (PR_STAGES) ו"ממתין ל-" מוצגים בעברית; המזהים המקוריים נשמרים.
 */
import { PR_STAGES, waitingFor } from './statusLabels.js'

export const DEFAULT_PR_POLICY = Object.freeze({
  minApprovals: 1, // גם כשהמאגר אינו דורש סקירה — בדיקות ירוקות בלי אף סקירה אינן "מועמד"
  requireApprovalOnHead: true, // אישור שניתן על קומיט קודם אינו נחשב
  skippedRequiredCountsAsPass: false,
  allowUnknownProtection: false, // לא ידוע אילו בדיקות נדרשות (למשל Ruleset) — לא מסמנים מועמד
  candidateLabel: null, // שם תווית "מועמד למיזוג", אם הארגון בחר כזו; null = בלי תווית
})

const lc = (s) => String(s || '').toLowerCase()

/**
 * בדיקת ה-CI על ה-head הנוכחי.
 * @returns {{ ok: boolean, state: 'passing'|'failing'|'pending'|'unknown', reasons: string[] }}
 */
export function evaluateCi(pr, policy = DEFAULT_PR_POLICY) {
  const ci = pr.ci || {}
  const reasons = []
  if (!pr.headSha || !ci.sha) return { ok: false, state: 'unknown', reasons: ['לא ניתן לאמת על איזה קומיט רצו הבדיקות'] }
  if (ci.sha !== pr.headSha) return { ok: false, state: 'pending', reasons: ['תוצאות הבדיקות שייכות לקומיט קודם — ממתינים לבדיקות על הקומיט הנוכחי'] }
  if (ci.state === 'failing') return { ok: false, state: 'failing', reasons: ['בדיקות נכשלו'] }
  if (ci.state === 'pending') return { ok: false, state: 'pending', reasons: ['בדיקות רצות'] }
  if (ci.didNotRun) return { ok: false, state: 'pending', reasons: ['הבדיקות המלאות לא רצו (חסרה התווית run-ci)'] }
  const required = pr.protection?.requiredChecks || []
  const statuses = ci.checks || {}
  for (const name of required) {
    const s = statuses[name]
    if (s === 'success' || (s === 'skipped' && policy.skippedRequiredCountsAsPass)) continue
    if (s === 'failure') return { ok: false, state: 'failing', reasons: [`הבדיקה הנדרשת ${name} נכשלה`] }
    if (s === 'skipped') { reasons.push(`הבדיקה הנדרשת ${name} דולגה`); continue }
    reasons.push(s === 'pending' ? `הבדיקה הנדרשת ${name} עדיין רצה` : `הבדיקה הנדרשת ${name} לא רצה`)
  }
  if (reasons.length) return { ok: false, state: 'pending', reasons }
  if (ci.state !== 'passing') return { ok: false, state: 'unknown', reasons: ['מצב הבדיקות לא ידוע'] }
  return { ok: true, state: 'passing', reasons: [] }
}

/** אישורי סקירה תקפים: לא מהמחבר, לא מבוטלים, ועל ה-head הנוכחי (אלא אם הוגדר אחרת) */
export function validApprovals(pr, policy = DEFAULT_PR_POLICY) {
  const author = lc(pr.author)
  return (pr.reviews?.approvals || []).filter((a) => a?.login && lc(a.login) !== author && !a.dismissed && (!policy.requireApprovalOnHead || (pr.headSha && a.sha === pr.headSha)))
}

/**
 * @param {object} pr  עובדות ה-PR (ראו prFacts.js)
 * @param {Partial<typeof DEFAULT_PR_POLICY>} [policyOverride]
 */
export function computePrStage(pr, policyOverride = {}) {
  const policy = { ...DEFAULT_PR_POLICY, ...policyOverride }
  const reasons = []
  const blockers = []
  const result = (stage, wait, extra = {}) => {
    const mergeCandidate = stage === 'merge-candidate'
    const labels = pr.labels || []
    return {
      key: pr.key ?? null, stage, stageHe: PR_STAGES[stage].he, waitingFor: waitingFor(wait), reasons, blockers, mergeCandidate,
      labelProposal: policy.candidateLabel
        ? (mergeCandidate && !labels.includes(policy.candidateLabel) ? { add: policy.candidateLabel }
          : !mergeCandidate && labels.includes(policy.candidateLabel) ? { remove: policy.candidateLabel } : null)
        : null,
      ...extra,
    }
  }
  if (pr.merged) return result('merged', 'none')
  if (pr.state !== 'open') return result('closed', 'none')
  if (pr.draft) { reasons.push('הבקשה בטיוטה'); return result('draft', 'author') }

  const ci = evaluateCi(pr, policy)
  const approvals = validApprovals(pr, policy)
  const threads = pr.threads?.unresolved

  if (pr.mergeable === 'CONFLICTING' || pr.mergeStateStatus === 'DIRTY') { reasons.push('יש התנגשות מיזוג'); return result('conflicts', 'author') }
  if (pr.reviews?.decision === 'CHANGES_REQUESTED' || (pr.reviews?.changesRequestedBy || []).length) { reasons.push('סוקר ביקש שינויים'); return result('changes-requested', 'author') }
  if (ci.state === 'failing') { reasons.push(...ci.reasons); return result('ci-failed', 'author') }
  if (threads > 0) { reasons.push(`${threads} שרשורי סקירה לא פתורים`); return result('waiting-author', 'author') }
  if (pr.mergeStateStatus === 'BEHIND') { reasons.push('הענף מאחורי ענף הבסיס ודרוש עדכון'); return result('needs-base-update', 'author') }
  if (pr.protection?.strict && pr.ci?.baseSha && pr.baseSha && pr.ci.baseSha !== pr.baseSha) { reasons.push('הבדיקות רצו מול גרסה ישנה של ענף הבסיס'); return result('needs-base-update', 'author') }
  if (!ci.ok) { reasons.push(...ci.reasons); return result('waiting-ci', 'ci') }

  // מכאן הבדיקות ירוקות על ה-head הנוכחי. זה עדיין לא "מועמד": נדרשות סקירה, ושהכול ניתן לאימות.
  if (pr.reviews?.decision === 'REVIEW_REQUIRED' || approvals.length < Math.max(policy.minApprovals, pr.protection?.requiredApprovals || 0)) {
    const staleOnly = !approvals.length && (pr.reviews?.approvals || []).some((a) => a?.login && lc(a.login) !== lc(pr.author) && !a.dismissed)
    reasons.push(staleOnly ? 'האישור ניתן על קומיט קודם — נדרשת סקירה מחדש' : 'נדרש אישור סקירה (הבדיקות הירוקות לבדן אינן מספיקות)')
    return result('waiting-review', 'reviewer')
  }
  if (pr.reviews?.decision && pr.reviews.decision !== 'APPROVED') { reasons.push('החלטת הסקירה אינה "אושר"'); return result('waiting-review', 'reviewer') }

  const openDeps = (pr.dependsOn || []).filter((d) => !d.merged)
  if (openDeps.length) blockers.push({ code: 'dependency', he: `תלוי ב-PR שטרם מוזג: ${openDeps.map((d) => d.key).join(', ')}` })
  if (!pr.protection?.known && !policy.allowUnknownProtection) blockers.push({ code: 'unverified-protection', he: 'לא ניתן לאמת את כללי ההגנה (Branch protection / Ruleset) — לא מסומן כמועמד למיזוג' })
  if (pr.mergeable !== 'MERGEABLE') blockers.push({ code: 'mergeability-unknown', he: 'GitHub טרם חישב אם אפשר למזג' })
  if (threads == null) blockers.push({ code: 'threads-unknown', he: 'לא ידוע אם נותרו שרשורי סקירה לא פתורים' })
  if (blockers.length) {
    reasons.push(...blockers.map((b) => b.he))
    return result('waiting-review', openDeps.length ? 'dependency' : 'maintainer')
  }
  reasons.push('אושר על הקומיט הנוכחי, הבדיקות הנדרשות עברו עליו, ואין חוסם. ההחלטה למזג נשארת למתחזק')
  return result('merge-candidate', 'maintainer', { inMergeQueue: Boolean(pr.mergeQueue?.queued) })
}
