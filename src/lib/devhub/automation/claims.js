/**
 * "קח לטיפולי" ושחרור (§28, §32) מעל תשתית הפעולות של #330. כל ההחלטות והבדיקות בצד השרת; הממשק אינו שער.
 *
 * שני מסלולים:
 *  - ישיר: למי שיש לו תפקיד באתר (מפתח / מנהל) והרשאת triage לפחות ב-GitHub במאגר — הפעולה assign / unassign של #330.
 *  - claim מאושר: לכל השאר (מתנדב, מי שהרשאתו נשללה בדרך) — בקשה שנשמרת ב-store (מרחב claims) וממתינה לאישור מתחזק,
 *    שמבצע אז את ה-assign בעצמו, עם ההרשאה שלו.
 *
 * אין כאן "נעילה אטומית" מול GitHub: assign מוסיף משויך ואינו נכשל כשכבר יש אחר, ולכן שני מפתחים בו-זמנית יכולים
 * להיות משויכים לאותה משימה. ההגנה היא: קריאה טרייה לפני, expected לזיהוי שינוי (409 מה-handler), קריאה חוזרת
 * ואימות אחרי הכתיבה, ורישום כוונה (intent) ב-store כדי לזהות מפתח אחר שפעל באותו חלון. התנגשות מדווחת ("contested"),
 * לא נבלעת ולא נפתרת בשקט. רשומות ה-claim ב-store הן אטומיות (אינדקס ייחודי + גרסה) רק ביחס לבקשות דרך האתר.
 *
 * deps: { github:{loadIssueState,permission}, store, runAction(body)→{status,body}, now?, logger?, routingOnlyAssignees? }
 * actor: { login, userId, siteRole:boolean }
 */
import { createHash } from 'node:crypto'
import { permissionAtLeast } from '../../devhubActions/definitions.js'
import { writeAudit } from './audit.js'
import { developersOf } from './freeTasks.js'

export const CLAIM_REJECT_COOLDOWN_MS = 24 * 60 * 60_000
export const INTENT_WINDOW_MS = 2 * 60_000
/** תקרת בקשות claim ממתינות למשתמש (take + release יחד): מונעת הצפה שמסתירה בקשות אחרות ברשימות מוגבלות-אורך */
export const MAX_PENDING_CLAIMS_PER_USER = 20
const lower = (s) => String(s || '').toLowerCase()

export const CLAIM_MESSAGES = Object.freeze({
  taken: 'המשימה נלקחה ושויכה אליכם.',
  already_mine: 'המשימה כבר משויכת אליכם.',
  not_free: 'המשימה כבר אינה פנויה: משויך אליה מישהו אחר.',
  closed: 'המשימה נסגרה ולכן אי אפשר לקחת אותה.',
  closed_during: 'המשימה נסגרה בזמן הפעולה. השיוך נשאר, אבל אין מה לטפל בה.',
  not_found: 'המשימה לא נמצאה.',
  moved: 'המשימה הועברה למאגר אחר. רעננו את הרשימה.',
  conflict: 'המשימה השתנתה בידי מישהו אחר בזמן הפעולה. רעננו ובדקו שוב.',
  contested: 'שני מפתחים נשויכו לאותה משימה. תאמו ביניכם, ומי שלא ממשיך — ישחרר.',
  verify_failed: 'הבקשה נשלחה אך השיוך לא נראה ב-GitHub. בדקו שם לפני ניסיון חדש.',
  would_take: 'תוכנית בלבד: המשימה הייתה משויכת אליכם.',
  would_request: 'תוכנית בלבד: הייתה נשמרת בקשה לקחת את המשימה, לאישור מתחזק.',
  requested: 'אין לכם הרשאת שיוך ישיר, ולכן נשמרה בקשה לאישור מתחזק.',
  already_requested: 'הבקשה שלכם כבר ממתינה לאישור מתחזק.',
  claim_rejected: 'הבקשה הקודמת נדחתה. אפשר לנסות שוב מאוחר יותר.',
  too_many_claims: 'יש לכם יותר מדי בקשות ממתינות. בטלו בקשות קיימות או המתינו להכרעה לפני בקשה חדשה.',
  cancelled: 'הבקשה בוטלה.',
  would_cancel: 'תוכנית בלבד: הבקשה הייתה מבוטלת.',
  not_pending: 'הבקשה כבר אינה ממתינה (אושרה, נדחתה או בוטלה).',
  approved: 'הבקשה אושרה והמשימה שויכה למבקש.',
  rejected: 'הבקשה נדחתה.',
  superseded: 'מישהו אחר כבר שויך למשימה, ולכן הבקשה הוחלפה.',
  released: 'השיוך הוסר והמשימה פנויה.',
  already_released: 'המשימה כבר אינה משויכת אליכם.',
  release_requested: 'אין לכם הרשאה להסיר שיוך ישירות, ולכן נשמרה בקשת שחרור לאישור מתחזק.',
  would_release: 'תוכנית בלבד: השיוך היה מוסר.',
  forbidden: 'אין לכם הרשאה לפעולה הזו במאגר.',
  permission_changed: 'ההרשאה שלכם השתנתה בזמן הפעולה.',
  action_disabled: 'הפעולה הזו כבויה באתר (מתג הפעולה כבוי), ולא נשלח דבר ל-GitHub.',
  error: 'הפעולה נכשלה. בדקו את המצב ב-GitHub לפני ניסיון חדש.',
})

const out = (ok, outcome, extra = {}) => ({ ok, outcome, message: CLAIM_MESSAGES[outcome] || outcome, ...extra })
// בלי clientKey המפתח נגזר גם מהפריט (repo#number): אחרת אותה פעולה על שני issues שונים הייתה חולקת מפתח idempotency
const requestKey = (userId, clientKey, tag, itemKey = '') => `${tag}_${createHash('sha256').update(`${userId}:${clientKey || `auto:${lower(itemKey)}`}:${tag}`).digest('hex').slice(0, 40)}`
const claimKey = (nodeId, login, kind) => `${nodeId}:${lower(login)}:${kind}`

async function load(deps, repo, number) {
  const state = await deps.github.loadIssueState(repo, number)
  if (!state) return { error: out(false, 'not_found') }
  if ((state.repo && lower(state.repo) !== lower(repo)) || (state.repoOwner && lower(state.repoOwner) !== 'otzaria') || state.number !== number) return { error: out(false, 'moved') } // בלי שם המאגר החדש: הוא יכול להיות פרטי
  return { state }
}
const devs = (deps, state) => developersOf({ assignees: state.assignees }, new Set(deps.routingOnlyAssignees || []))
const isOpen = (state) => lower(state.state) === 'open'

async function audit(deps, actor, entry) {
  await writeAudit({ store: deps.store, logger: deps.logger, now: deps.now }, { kind: 'claims', actor: actor.login, actorKind: 'human-via-site', origin: 'human', ...entry })
}

/** האם הפועל רשאי לשייך ישירות במאגר (תפקיד באתר + הרשאת GitHub טרייה) */
async function canDirect(deps, actor, repo) {
  if (!actor.siteRole) return { direct: false, permission: null }
  const permission = await deps.github.permission(repo, actor.login)
  return { direct: permissionAtLeast(permission, 'triage'), permission }
}

async function rereadAfter(deps, repo, number) {
  try { return (await load(deps, repo, number)).state ?? null } catch { return null }
}

/** כוונה לקחת משימה: מאפשרת לזהות מפתח אחר שפעל באותו חלון, גם לפני שהשיוך שלו נראה ב-GitHub */
async function recordIntent(deps, actor, state) {
  const key = `${state.issueId}:${lower(actor.login)}`
  const ins = await deps.store.insertIfAbsent('intent', key, { login: actor.login, at: new Date((deps.now || Date.now)()).toISOString() }, { ttlMs: INTENT_WINDOW_MS })
  if (!ins.inserted && ins.record) await deps.store.replaceIfVersion('intent', key, ins.record.version, { login: actor.login, at: new Date((deps.now || Date.now)()).toISOString() }, { ttlMs: INTENT_WINDOW_MS })
}
async function otherIntents(deps, actor, state) {
  const rows = await deps.store.list('intent', { keyPrefix: `${state.issueId}:` })
  return rows.map((r) => r.value).filter((v) => lower(v.login) !== lower(actor.login)).sort((a, b) => String(a.at).localeCompare(String(b.at)))
}

// ===== קח לטיפולי =====
/**
 * @param {*} deps
 * @param {{ actor: object, repo: string, number: number, dryRun?: boolean, clientKey?: string }} req
 */
export async function takeTask(deps, { actor, repo, number, dryRun = false, clientKey = null }) {
  const { state, error } = await load(deps, repo, number)
  if (error) return error
  if (!isOpen(state)) return out(false, 'closed')
  const me = lower(actor.login)
  const current = devs(deps, state)
  if (current.some((a) => lower(a) === me)) return out(true, 'already_mine', { assignees: state.assignees })
  if (current.length) return out(false, 'not_free', { assignees: current })

  const { direct } = await canDirect(deps, actor, repo)
  if (!direct) return requestClaim(deps, { actor, state, repo, number, dryRun, kind: 'take' })

  if (!dryRun) await recordIntent(deps, actor, state)
  const res = await deps.runAction({ action: 'assign', repo, number, assignee: actor.login, expected: [...state.assignees], dryRun, idempotencyKey: requestKey(actor.userId, clientKey, 'take', `${repo}#${number}`) })
  const b = res.body || {}
  if (res.status === 200 && b.result === 'dry-run') return out(true, 'would_take', { plan: b.plan })
  if (res.status === 403 && b.error === 'action_disabled') return out(false, 'action_disabled')
  if (res.status === 409 && b.error === 'conflict') {
    const re = await rereadAfter(deps, repo, number)
    if (re && devs(deps, re).some((a) => lower(a) === me)) return out(true, 'already_mine', { assignees: re.assignees })
    await audit(deps, actor, { itemKey: `${repo}#${number}`, nodeId: state.issueId, outcome: 'conflict', detail: { current: re?.assignees ?? null } })
    return out(false, re && !isOpen(re) ? 'closed' : 'conflict', { assignees: re?.assignees ?? b.current ?? null })
  }
  if (res.status === 403 && ['github_permission', 'forbidden_role', 'github_not_linked'].includes(b.error)) {
    // ההרשאה השתנתה בין הבדיקה לכתיבה — בקשה מאושרת במקום
    const fallback = await requestClaim(deps, { actor, state, repo, number, dryRun, kind: 'take' })
    return { ...fallback, fellBackToClaim: true }
  }
  if (res.status === 404) return out(false, 'not_found')
  if (res.status !== 200 || !b.ok) {
    // כישלון, ובפרט לא-ודאי: ייתכן שהכתיבה כן עברה — בודקים לפני שמדווחים
    const re = await rereadAfter(deps, repo, number)
    if (re && devs(deps, re).some((a) => lower(a) === me)) return finishTake(deps, actor, repo, number, re)
    return out(false, 'error', { status: res.status, error: b.error, detail: b.message, uncertain: Boolean(b.uncertain) })
  }
  return finishTake(deps, actor, repo, number, await rereadAfter(deps, repo, number), state)
}

/** אימות אחרי כתיבה: קריאה חוזרת ובדיקת התנגשות */
async function finishTake(deps, actor, repo, number, re, before = null) {
  const me = lower(actor.login)
  if (!re) return out(false, 'verify_failed')
  const itemKey = `${repo}#${number}`
  if (!devs(deps, re).some((a) => lower(a) === me)) { await audit(deps, actor, { itemKey, nodeId: re.issueId, outcome: 'verify_failed' }); return out(false, 'verify_failed', { assignees: re.assignees }) }
  const others = devs(deps, re).filter((a) => lower(a) !== me)
  const concurrent = before ? await otherIntents(deps, actor, before) : []
  if (!isOpen(re)) { await audit(deps, actor, { itemKey, nodeId: re.issueId, outcome: 'closed_during' }); return out(false, 'closed_during', { assignees: re.assignees }) }
  if (others.length) {
    await audit(deps, actor, { itemKey, nodeId: re.issueId, outcome: 'contested', detail: { others, firstIntent: concurrent[0]?.login ?? null } })
    return out(true, 'contested', { assignees: re.assignees, others, suggestion: concurrent[0] ? `${concurrent[0].login} ביקש ראשון (לפי האתר; המלצה בלבד)` : null })
  }
  await audit(deps, actor, { itemKey, nodeId: re.issueId, outcome: 'taken', detail: concurrent.length ? { concurrentIntent: concurrent.map((c) => c.login) } : undefined })
  return out(true, 'taken', { assignees: re.assignees, concurrentIntent: concurrent.map((c) => c.login) })
}

// ===== בקשות claim (take / release) =====
async function requestClaim(deps, { actor, state, repo, number, dryRun, kind }) {
  const nodeId = state.issueId
  const key = claimKey(nodeId, actor.login, kind)
  const wouldOutcome = kind === 'take' ? 'would_request' : 'would_release'
  const outcome = kind === 'take' ? 'requested' : 'release_requested'
  const now = (deps.now || Date.now)()
  const value = (status = 'pending') => ({ nodeId, repo, number, key: `${repo}#${number}`, claimant: actor.login, kind, status, createdAt: new Date(now).toISOString(), decidedAt: null, decidedBy: null, reason: null })
  const existing = await deps.store.get('claims', key)
  if (dryRun) return out(true, wouldOutcome, { claim: existing?.value ?? null })
  const pendingCap = async () => {
    const rows = await deps.store.list('claims', { keySuffix: `:${lower(actor.login)}:${kind}`, limit: 1000 })
    const other = await deps.store.list('claims', { keySuffix: `:${lower(actor.login)}:${kind === 'take' ? 'release' : 'take'}`, limit: 1000 })
    return [...rows, ...other].filter((r) => r.value?.status === 'pending').length >= MAX_PENDING_CLAIMS_PER_USER
  }
  const others = async () => (await deps.store.list('claims', { keyPrefix: `${nodeId}:`, limit: 50 })).map((r) => r.value).filter((v) => v.status === 'pending' && v.kind === kind && lower(v.claimant) !== lower(actor.login)).map((v) => v.claimant)
  if (existing) {
    const v = existing.value
    if (v.status === 'pending') return out(true, 'already_requested', { claim: v, otherPending: await others() })
    if (v.status === 'rejected' && now - Date.parse(v.decidedAt) < CLAIM_REJECT_COOLDOWN_MS) return out(false, 'claim_rejected', { claim: v })
    if (await pendingCap()) return out(false, 'too_many_claims')
    const rep = await deps.store.replaceIfVersion('claims', key, existing.version, value())
    if (!rep.ok) return out(true, 'already_requested', { claim: rep.record?.value ?? null })
    await audit(deps, actor, { itemKey: `${repo}#${number}`, nodeId, claimId: key, outcome: 'claim-reopened' })
    return out(true, outcome, { claim: rep.record.value, otherPending: await others() })
  }
  if (await pendingCap()) return out(false, 'too_many_claims')
  const ins = await deps.store.insertIfAbsent('claims', key, value())
  if (!ins.inserted) return out(true, 'already_requested', { claim: ins.record?.value ?? null })
  await audit(deps, actor, { itemKey: `${repo}#${number}`, nodeId, claimId: key, outcome: 'claim-created' })
  return out(true, outcome, { claim: ins.record.value, otherPending: await others() })
}

/** ביטול בקשה על ידי המבקש עצמו (המפתח כולל את שם המבקש — אי אפשר לבטל בקשה של אחר) */
export async function cancelClaim(deps, { actor, repo, number, kind = 'take', dryRun = false }) {
  const { state, error } = await load(deps, repo, number)
  if (error) return error
  const key = claimKey(state.issueId, actor.login, kind)
  const rec = await deps.store.get('claims', key)
  if (!rec || rec.value.status !== 'pending') return out(false, 'not_pending', { claim: rec?.value ?? null })
  if (dryRun) return out(true, 'would_cancel', { claim: rec.value })
  const rep = await deps.store.replaceIfVersion('claims', key, rec.version, { ...rec.value, status: 'cancelled', decidedAt: new Date((deps.now || Date.now)()).toISOString(), decidedBy: actor.login })
  if (!rep.ok) return out(false, 'not_pending', { claim: rep.record?.value ?? null }) // מישהו הכריע ביניים
  await audit(deps, actor, { itemKey: `${repo}#${number}`, nodeId: state.issueId, claimId: key, outcome: 'claim-cancelled' })
  return out(true, 'cancelled', { claim: rep.record.value })
}

export async function listPendingClaims(deps, { nodeId }) {
  return (await deps.store.list('claims', { keyPrefix: `${nodeId}:`, limit: 100 })).map((r) => r.value).filter((v) => v.status === 'pending')
}

async function settle(deps, rec, status, by, reason = null) {
  return deps.store.replaceIfVersion('claims', rec.key, rec.version, { ...rec.value, status, decidedAt: new Date((deps.now || Date.now)()).toISOString(), decidedBy: by, reason })
}

/** סימון בקשות אחרות שממתינות לאותה משימה כמוחלפות (best-effort; כל אחת ב-CAS נפרד) */
async function supersedeOthers(deps, nodeId, exceptKey, by, kind) {
  const rows = await deps.store.list('claims', { keyPrefix: `${nodeId}:`, limit: 100 })
  const done = []
  for (const r of rows) {
    if (r.key === exceptKey || r.value.status !== 'pending' || r.value.kind !== kind) continue
    if ((await settle(deps, r, 'superseded', by, 'task-taken')).ok) done.push(r.value.claimant)
  }
  return done
}

/**
 * אישור או דחייה של בקשה בידי מתחזק. דורש תפקיד באתר + הרשאת triage טרייה במאגר, ומבוצע עם ההרשאה של המאשר.
 * @param {{ decision: 'approve'|'reject', claimant: string, kind?: 'take'|'release', reason?: string }} req
 */
export async function decideClaim(deps, { actor, repo, number, claimant, decision, kind = 'take', dryRun = false, reason = null, clientKey = null }) {
  const { state, error } = await load(deps, repo, number)
  if (error) return error
  const { direct } = await canDirect(deps, actor, repo)
  if (!direct) return out(false, 'forbidden')
  const key = claimKey(state.issueId, claimant, kind)
  const rec = await deps.store.get('claims', key)
  if (!rec || rec.value.status !== 'pending') return out(false, 'not_pending', { claim: rec?.value ?? null })
  const itemKey = `${repo}#${number}`
  if (decision === 'reject') {
    if (dryRun) return out(true, 'rejected', { dryRun: true })
    const s = await settle(deps, rec, 'rejected', actor.login, reason)
    if (!s.ok) return out(false, 'not_pending', { claim: s.record?.value ?? null })
    await audit(deps, actor, { itemKey, nodeId: state.issueId, claimId: key, outcome: 'claim-rejected', detail: { claimant } })
    return out(true, 'rejected', { claim: s.record.value })
  }
  if (!isOpen(state)) {
    if (!dryRun) await settle(deps, rec, 'expired', actor.login, 'task-closed')
    return out(false, 'closed')
  }
  const current = devs(deps, state)
  if (kind === 'take' && current.length) {
    if (!dryRun && !current.some((a) => lower(a) === lower(claimant))) await settle(deps, rec, 'superseded', actor.login, 'task-not-free')
    return current.some((a) => lower(a) === lower(claimant)) ? out(true, 'already_mine', { assignees: state.assignees }) : out(false, 'not_free', { assignees: current })
  }
  if (kind === 'release' && !current.some((a) => lower(a) === lower(claimant))) {
    if (!dryRun) await settle(deps, rec, 'expired', actor.login, 'already-released')
    return out(true, 'already_released')
  }
  const res = await deps.runAction({ action: kind === 'take' ? 'assign' : 'unassign', repo, number, assignee: claimant, expected: [...state.assignees], dryRun, idempotencyKey: requestKey(actor.userId, clientKey, `${kind}-${lower(claimant)}`, `${repo}#${number}`) })
  const b = res.body || {}
  if (res.status === 200 && b.result === 'dry-run') return out(true, kind === 'take' ? 'would_take' : 'would_release', { plan: b.plan })
  if (res.status === 403 && b.error === 'action_disabled') return out(false, 'action_disabled')
  if (res.status === 409) return out(false, 'conflict', { assignees: b.current ?? null })
  if (res.status === 403) return out(false, 'permission_changed', { error: b.error })
  if (res.status !== 200 || !b.ok) return out(false, 'error', { status: res.status, error: b.error, uncertain: Boolean(b.uncertain) })
  const re = await rereadAfter(deps, repo, number)
  const has = re && devs(deps, re).some((a) => lower(a) === lower(claimant))
  if (!re || (kind === 'take' ? !has : has)) return out(false, 'verify_failed', { assignees: re?.assignees ?? null })
  const s = await settle(deps, rec, 'approved', actor.login, null)
  const superseded = kind === 'take' ? await supersedeOthers(deps, state.issueId, key, actor.login, 'take') : []
  await audit(deps, actor, { itemKey, nodeId: state.issueId, claimId: key, outcome: 'claim-approved', detail: { claimant, superseded } })
  return out(true, kind === 'take' ? 'approved' : 'released', { claim: s.record?.value ?? null, superseded, assignees: re.assignees })
}

// ===== שחרור =====
export async function releaseTask(deps, { actor, repo, number, assignee = null, dryRun = false, clientKey = null }) {
  const { state, error } = await load(deps, repo, number)
  if (error) return error
  const target = assignee || actor.login
  const self = lower(target) === lower(actor.login)
  if (!state.assignees.some((a) => lower(a) === lower(target))) return out(true, 'already_released', { assignees: state.assignees })
  const { direct } = await canDirect(deps, actor, repo)
  if (!direct) {
    if (!self) return out(false, 'forbidden')
    return requestClaim(deps, { actor, state, repo, number, dryRun, kind: 'release' })
  }
  const res = await deps.runAction({ action: 'unassign', repo, number, assignee: target, expected: [...state.assignees], dryRun, idempotencyKey: requestKey(actor.userId, clientKey, `release-${lower(target)}`, `${repo}#${number}`) })
  const b = res.body || {}
  if (res.status === 200 && b.result === 'dry-run') return out(true, 'would_release', { plan: b.plan })
  if (res.status === 403 && b.error === 'action_disabled') return out(false, 'action_disabled')
  if (res.status === 409) {
    const re = await rereadAfter(deps, repo, number)
    if (re && !re.assignees.some((a) => lower(a) === lower(target))) return out(true, 'already_released', { assignees: re.assignees })
    return out(false, 'conflict', { assignees: re?.assignees ?? b.current ?? null })
  }
  if (res.status === 403) return out(false, 'permission_changed', { error: b.error })
  if (res.status !== 200 || !b.ok) return out(false, 'error', { status: res.status, error: b.error, uncertain: Boolean(b.uncertain) })
  const re = await rereadAfter(deps, repo, number)
  if (!re || re.assignees.some((a) => lower(a) === lower(target))) return out(false, 'verify_failed', { assignees: re?.assignees ?? null })
  await audit(deps, actor, { itemKey: `${repo}#${number}`, nodeId: state.issueId, outcome: 'released', detail: { assignee: target } })
  return out(true, 'released', { assignees: re.assignees })
}
