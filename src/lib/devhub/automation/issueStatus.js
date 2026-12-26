/**
 * מנוע התקדמות הסטטוס של issue — פונקציה טהורה: מחשבת את המצב הרצוי מהעובדות האמיתיות. אין כאן רשת ואין כתיבה.
 *
 * מבחין בין שלושה דברים שונים (לא מכפיל מצבים):
 *   סטטוס ה-Issue המובנה של GitHub (Backlog / Todo / In progress / In review / Done / Not planned / Duplicate),
 *   ערך Status בלוח העבודה (כשהיכולת המובנית אינה זמינה במאגר), ושדה נפרד "ממתין ל-" (waitingFor).
 *
 * כלל ברזל: Done / Not planned / Duplicate סוגרים issue. המנוע לעולם אינו פולט מעבר סגירה ב-transitions — רק
 * "הצעה" (proposals) שדורשת אישור אדם. issue שכבר סגור מוצג כפי שהוא, והמנוע אינו כותב לו סטטוס מובנה.
 *
 * עובדות הקלט (facts):
 *  { key, nodeId, state:'open'|'closed', stateReason:'completed'|'not_planned'|'duplicate'|'reopened'|null, reopenedAt?,
 *    assignees:[], triaged:boolean, awaitingInfo?:boolean,
 *    current:{ nativeStatus:'Backlog'…|null, projectStatus:string|null },
 *    capabilities:{ nativeStatuses:boolean },
 *    prs:[{ key, state:'open'|'closed', merged, mergedAt?, draft, stage (מ-computePrStage), closes:[keys] }],
 *    subIssues:{ total, completed, inProgress? }|null, blockedBy:[{key, state}],
 *    release:{ required:boolean, released:boolean }|null,
 *    manual:{ status, actor, at }|null }  // החלטה ידנית של מתחזק — מוגנת
 */
import { createHash } from 'node:crypto'
import {
  NATIVE_STATUSES, PROJECT_STATUS_AWAITING_INFO, PROJECT_STATUS_FOR, PROJECT_STATUS_MERGED_UNRELEASED, isClosingNative, nativeKeyFromId, waitingFor,
} from './statusLabels.js'

export const DEFAULT_ISSUE_POLICY = Object.freeze({
  assignedMeansInProgress: false, // GitHub מקדם משימה משויכת לבעבודה? לא מוכח — ברירת מחדל: משויך ללא PR נשאר "לביצוע"
})

// סדר "הכי קרוב למיזוג" כשיש כמה PR פתוחים לאותו issue
const STAGE_RANK = ['merge-candidate', 'waiting-review', 'waiting-ci', 'needs-base-update', 'waiting-author', 'changes-requested', 'ci-failed', 'conflicts']
const WAIT_FOR_STAGE = {
  'merge-candidate': 'maintainer', 'waiting-review': 'reviewer', 'waiting-ci': 'ci', 'needs-base-update': 'author',
  'waiting-author': 'author', 'changes-requested': 'author', 'ci-failed': 'author', conflicts: 'author',
}
const rank = (stage) => { const i = STAGE_RANK.indexOf(stage); return i === -1 ? STAGE_RANK.length : i }
const STATE_REASON_TO_NATIVE = { completed: 'DONE', not_planned: 'NOT_PLANNED', duplicate: 'DUPLICATE' }

const nativeView = (key) => (key ? { key, id: NATIVE_STATUSES[key].id, he: NATIVE_STATUSES[key].he, closes: NATIVE_STATUSES[key].closes } : null)
const stable = (v) => (v === null || typeof v !== 'object' ? JSON.stringify(v) : Array.isArray(v) ? `[${v.map(stable).join(',')}]` : `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`)

/** hash של העובדות שהחישוב נשען עליהן — חלק ממפתח ה-idempotency של מעבר */
export function factsDigest(facts) {
  const { key, nodeId, state, stateReason, assignees, triaged, awaitingInfo, current, prs, subIssues, blockedBy, release, manual } = facts
  return createHash('sha256').update(stable({ key, nodeId, state, stateReason, assignees, triaged, awaitingInfo, current, prs: (prs || []).map((p) => ({ key: p.key, state: p.state, merged: p.merged, draft: p.draft, stage: p.stage })), subIssues, blockedBy, release, manual })).digest('hex').slice(0, 32)
}

/**
 * @param {object} facts
 * @param {Partial<typeof DEFAULT_ISSUE_POLICY>} [policyOverride]
 */
export function computeIssueStatus(facts, policyOverride = {}) {
  const policy = { ...DEFAULT_ISSUE_POLICY, ...policyOverride }
  const reasons = []
  const attention = []
  const proposals = []
  const supportsNative = Boolean(facts.capabilities?.nativeStatuses)
  const currentNativeKey = nativeKeyFromId(facts.current?.nativeStatus)
  const currentProject = facts.current?.projectStatus ?? null
  const digest = factsDigest(facts)

  // ===== issue סגור: משקפים את המציאות, לא כותבים סטטוס מובנה =====
  if (facts.state === 'closed') {
    const nativeKey = STATE_REASON_TO_NATIVE[facts.stateReason] || 'DONE'
    const project = PROJECT_STATUS_FOR[nativeKey]
    const transitions = []
    if (project && currentProject !== project && !facts.manual) transitions.push({ field: 'project', from: currentProject, to: project, closing: false })
    reasons.push(`ה-issue סגור (${NATIVE_STATUSES[nativeKey].he})`)
    return {
      key: facts.key ?? null, state: 'closed', native: nativeView(nativeKey), project, waitingFor: waitingFor('none'),
      desired: { nativeStatus: null, projectStatus: project }, observedNative: nativeView(nativeKey),
      changed: transitions.length > 0, transitions, proposals, protected: Boolean(facts.manual), reasons, attention, digest,
    }
  }

  const prs = facts.prs || []
  const reopenedAt = facts.reopenedAt ? Date.parse(facts.reopenedAt) : null
  // issue שנפתח מחדש: PR שמוזג לפני הפתיחה מחדש אינו נחשב השלמה
  const counted = (p) => p.merged && (!reopenedAt || (p.mergedAt && Date.parse(p.mergedAt) > reopenedAt))
  const openPrs = prs.filter((p) => p.state === 'open' && !p.merged)
  const readyOpen = openPrs.filter((p) => !p.draft)
  const draftOpen = openPrs.filter((p) => p.draft)
  const mergedPrs = prs.filter(counted)
  const closedUnmerged = prs.filter((p) => p.state === 'closed' && !p.merged)
  const subs = facts.subIssues && facts.subIssues.total > 0 ? facts.subIssues : null
  const subsDone = subs ? subs.completed >= subs.total : true
  const openBlockers = (facts.blockedBy || []).filter((b) => b.state === 'open')
  const assigned = (facts.assignees || []).length > 0

  if (facts.stateReason === 'reopened') reasons.push('ה-issue נפתח מחדש')
  if (prs.some((p) => p.closes?.length > 1)) reasons.push('PR אחד מקושר למספר issues')
  if (prs.length > 1) reasons.push(`${prs.length} PR מקושרים ל-issue`)
  if (closedUnmerged.length) { reasons.push('PR מקושר נסגר ללא מיזוג'); if (!openPrs.length && !mergedPrs.length) attention.push('PR נסגר ללא מיזוג ואין כרגע עבודה פתוחה') }

  let native
  let wait
  let project = null
  if (facts.awaitingInfo && !openPrs.length) {
    native = 'BACKLOG'; wait = 'info'; project = PROJECT_STATUS_AWAITING_INFO; reasons.push('ממתין למידע מהמדווח')
  } else if (readyOpen.length) {
    const best = [...readyOpen].sort((a, b) => rank(a.stage) - rank(b.stage))[0]
    native = 'IN_REVIEW'; wait = WAIT_FOR_STAGE[best.stage] || 'reviewer'
    reasons.push(`יש PR מוכן לסקירה (${best.key})`)
  } else if (draftOpen.length) {
    native = 'IN_PROGRESS'; wait = 'author'; reasons.push(`יש PR בטיוטה (${draftOpen[0].key})`)
  } else if (mergedPrs.length && subsDone) {
    native = 'IN_REVIEW'
    if (facts.release?.required && !facts.release.released) {
      wait = 'release'; project = PROJECT_STATUS_MERGED_UNRELEASED
      reasons.push('התיקון מוזג וממתין להפצה')
    } else {
      wait = 'maintainer'
      reasons.push('כל ה-PR המקושרים מוזגו')
      proposals.push({ type: 'propose-close', target: 'DONE', targetHe: NATIVE_STATUSES.DONE.he, requiresApproval: true, reason: 'כל התיקונים מוזגו' + (facts.release?.required ? ' והשחרור בוצע' : ''), reasonCode: 'all-merged' })
    }
  } else if (subs) {
    if (subsDone && !openPrs.length) {
      native = 'IN_REVIEW'; wait = 'maintainer'; reasons.push(`כל ${subs.total} משימות המשנה הושלמו`)
      proposals.push({ type: 'propose-close', target: 'DONE', targetHe: NATIVE_STATUSES.DONE.he, requiresApproval: true, reason: 'כל משימות המשנה הושלמו', reasonCode: 'subissues-done' })
    } else if (subs.completed > 0 || subs.inProgress > 0) {
      native = 'IN_PROGRESS'; wait = 'none'; reasons.push(`${subs.completed} מתוך ${subs.total} משימות משנה הושלמו`)
    } else {
      native = facts.triaged ? 'TODO' : 'BACKLOG'; wait = facts.triaged ? 'developer' : 'triage'
    }
  } else if (assigned) {
    native = policy.assignedMeansInProgress ? 'IN_PROGRESS' : 'TODO'
    wait = 'none'
    reasons.push(policy.assignedMeansInProgress ? 'משויך למפתח' : 'משויך למפתח, טרם נפתחה עבודה')
  } else if (facts.triaged) {
    native = 'TODO'; wait = 'developer'; reasons.push('סווג ואין מי שמטפל בו')
  } else {
    native = 'BACKLOG'; wait = 'triage'; reasons.push('ממתין לסיווג')
  }
  if (openBlockers.length) { wait = 'dependency'; reasons.push(`חסום בידי ${openBlockers.map((b) => b.key).join(', ')}`); if (native === 'IN_PROGRESS' && !openPrs.length && !subs) native = 'TODO' }
  if (project == null) project = PROJECT_STATUS_FOR[native]

  const computed = { native: nativeView(native), project }
  // ===== החלטה ידנית של מתחזק: מוגנת. מציגים מה שהנתונים מצביעים עליו, אבל לא משנים =====
  if (facts.manual) {
    const drift = (supportsNative ? currentNativeKey !== native : false) || currentProject !== project
    if (drift) attention.push(`החלטה ידנית של ${facts.manual.actor || 'מתחזק'} נשמרת; הנתונים מצביעים על "${NATIVE_STATUSES[native].he}"`)
    return {
      key: facts.key ?? null, state: 'open', native: nativeView(currentNativeKey), project: currentProject, waitingFor: waitingFor(wait),
      desired: { nativeStatus: currentNativeKey ? NATIVE_STATUSES[currentNativeKey].id : null, projectStatus: currentProject }, computed,
      changed: false, transitions: [], proposals, protected: true, reasons: [...reasons, 'החלטה ידנית של מתחזק — לא נדרסת'], attention, digest,
    }
  }

  const transitions = []
  if (supportsNative) {
    if (isClosingNative(native)) {
      // הגנה כפולה: לא אמור לקרות (native כאן תמיד לא-סוגר), אבל מעבר סוגר לעולם לא נפלט
      proposals.push({ type: 'propose-close', target: native, targetHe: NATIVE_STATUSES[native].he, requiresApproval: true, reason: 'הנתונים מצביעים על סגירה', reasonCode: 'guard' })
    } else if (currentNativeKey !== native) transitions.push({ field: 'native', from: facts.current?.nativeStatus ?? null, to: NATIVE_STATUSES[native].id, closing: false })
  }
  if (project && currentProject !== project) transitions.push({ field: 'project', from: currentProject, to: project, closing: false })

  return {
    key: facts.key ?? null, state: 'open', native: nativeView(native), project, waitingFor: waitingFor(wait),
    desired: { nativeStatus: supportsNative ? NATIVE_STATUSES[native].id : null, projectStatus: project },
    changed: transitions.length > 0, transitions, proposals, protected: false, reasons, attention, digest,
  }
}
