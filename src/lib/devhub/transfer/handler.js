/**
 * תזמור פעולות ההעברה / השכפול / הפיצול (POST — ה-route נכתב בידי מי שמחבר את הדפים, באותה צורה כמו
 * src/app/api/developers/actions/route.js). כל השערים בצד השרת, לפי הסדר:
 *
 *  1. מתג ראשי DEVELOPER_HUB_TRANSFER_ENABLED — כבוי: 404;  2. CSRF (Origin / Sec-Fetch-Site) — 403;  3. session — 401;
 *  4. תפקיד מה-DB (מפתח / מנהל כללי) — 403; הגבלת קצב למשתמש (deps.rateLimit) — 429 + retry-after, לפני כל קריאה ל-GitHub;  5. מתג הכלי (CLONE / SPLIT) — 403;  6. אימות קלט — 400;
 *  7. חשבון GitHub מקושר (403) והרשאה טרייה במאגרים המעורבים (403);
 *  8. עובדות טריות מ-GitHub, ובניית תוכנית (חוסמים ← 409);
 *  9. זיהוי שינוי: body.digest מול התוכנית הנוכחית — שונה: 409;
 * 10. dry-run (ברירת מחדל, dryRun:true, או אין טוקן כתיבה) או תצוגה מקדימה — מחזיר תוכנית בלי לכתוב;
 * 11. כתיבה אמיתית רק במאגרי בדיקה מיועדים (realWriteScope), בלי מתג חירום; ביצוע דרך יומן הריצה (idempotent וניתן להמשך);
 * 12. יומן פעולות (audit) לכל תוצאה.
 *
 * העברה אמיתית עצמה נשארת פעולת approve-transfer הקיימת (devhubActions); כאן יש לה תצוגה מקדימה ואימות אחרי, והשער
 * evaluateTransferGate (ראו 52 §4: שורת החיבור ב-devhubActions/handler.js).
 */
import { createHash } from 'node:crypto'
import { hasAppReportsAccess } from '../../roles.js'
import { checkSameOrigin } from '../../corrections/http.js'
import { describeGithubError, githubErrorInfo } from '../githubErrors.js'
import { permissionAtLeast } from '../../devhubActions/definitions.js'
import { writeAudit } from '../automation/audit.js'
import { stableStringify } from '../automation/idempotent.js'
import { actionsWriteToken } from '../../devhubActions/flags.js'
import { abandonRun, loadRun } from './journal.js'
import { isTransferDryRun, isTransferEnabled, isTransferFeatureEnabled, realWriteScope } from './flags.js'
import { buildTransferPreview } from './preflight.js'
import { loadPilotEvidence, recordPilotEvidence } from './pilotEvidence.js'
import { verifyTransferOutcome } from './verify.js'
import { buildClonePlan, executeClone } from './clone.js'
import { buildSplitPlan, computeSplitProgress, evaluateParentClose, executeSplit } from './split.js'

const REPO_RE = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/
const KEY_RE = /^[A-Za-z0-9_-]{8,100}$/
const SNAP_NS = 'transfer-snap'
const SNAP_TTL = 7 * 24 * 3600_000
const validNumber = (n) => Number.isInteger(n) && n > 0 && n <= 2147483647
const sha = (v) => createHash('sha256').update(stableStringify(v)).digest('hex')

export const TRANSFER_OPS = Object.freeze(['transfer-preview', 'transfer-verify', 'clone-preview', 'clone', 'split-preview', 'split', 'split-abandon', 'parent-close-check'])
const FEATURE_OF = { 'clone-preview': 'CLONE', clone: 'CLONE', 'split-preview': 'SPLIT', split: 'SPLIT', 'split-abandon': 'SPLIT', 'parent-close-check': 'SPLIT' }

const MESSAGES = {
  not_found: 'לא נמצא',
  csrf_rejected: 'הבקשה נדחתה: היא לא נשלחה מתוך האתר.',
  unauthorized: 'יש להתחבר.',
  forbidden_role: 'הפעולות פתוחות למפתחים ולמנהל כללי בלבד.',
  unknown_op: 'פעולה לא מוכרת.',
  feature_disabled: 'הכלי הזה כבוי באתר.',
  not_configured: 'החיבור ל-GitHub לא הוגדר בשרת.',
  github_not_linked: 'כדי לבצע פעולה צריך חשבון GitHub מקושר לחשבון באתר.',
  github_permission: 'לחשבון ה-GitHub המקושר אין הרשאה מספיקה במאגר הזה.',
  issue_not_found: 'ה-issue לא נמצא.',
  blocked: 'התוכנית חסומה. אפשר לראות את הסיבות ולתקן.',
  rate_limited: 'יותר מדי פעולות בזמן קצר. נסו שוב בעוד רגע.',
  digest_required: 'כתיבה אמיתית דורשת את ה-digest של התצוגה המקדימה. מריצים תצוגה מקדימה ומאשרים אותה.',
  conflict: 'התוכנית השתנתה מאז שהוצגה. הציגו אותה שוב ואשרו מחדש.',
  write_scope: 'כתיבה אמיתית אינה מותרת כאן.',
  location_not_visible: 'ה-issue נמצא עכשיו במקום שלחשבון ה-GitHub המקושר אין גישה אליו.',
  snapshot_missing: 'לא נמצאה תצוגה מקדימה קודמת להעברה הזו. מריצים תצוגה מקדימה לפני ההעברה.',
  report_data_missing: 'נתוני הדיווח לא זמינים לאימות.',
}
const fail = (status, error, extra = {}) => ({ status, body: { ok: false, error, message: MESSAGES[error] || error, ...extra } })

const repoOk = (r) => typeof r === 'string' && REPO_RE.test(r)

/** אימות קלט לכל פעולה. מחזיר { error } או את הקלט המנורמל */
function validateInput(op, b) {
  if (!repoOk(b.repo)) return { error: 'מאגר לא תקין' }
  if (!validNumber(b.number)) return { error: 'מספר issue לא תקין' }
  if (op === 'transfer-preview') return repoOk(b.targetRepo) ? { repo: b.repo, number: b.number, targetRepo: b.targetRepo } : { error: 'מאגר יעד לא תקין' }
  if (op === 'transfer-verify') return typeof b.snapshotKey === 'string' && KEY_RE.test(b.snapshotKey) ? { repo: b.repo, number: b.number, snapshotKey: b.snapshotKey } : { error: 'מפתח התצוגה המקדימה לא תקין' }
  if (op === 'clone-preview' || op === 'clone') {
    if (!repoOk(b.targetRepo)) return { error: 'מאגר יעד לא תקין' }
    const ordinal = b.ordinal == null ? 1 : b.ordinal
    if (!Number.isInteger(ordinal) || ordinal < 1 || ordinal > 5) return { error: 'מספר השכפול לא תקין' }
    const e = b.edits && typeof b.edits === 'object' && !Array.isArray(b.edits) ? b.edits : {}
    for (const k of ['title', 'body', 'milestoneTitle']) if (e[k] != null && typeof e[k] !== 'string') return { error: 'שדה עריכה לא תקין' }
    for (const k of ['labels', 'assignees']) if (e[k] != null && !(Array.isArray(e[k]) && e[k].length <= 30 && e[k].every((x) => typeof x === 'string' && x.length <= 100))) return { error: 'שדה עריכה לא תקין' }
    return { repo: b.repo, number: b.number, targetRepo: b.targetRepo, ordinal, edits: e }
  }
  if (op === 'split-preview' || op === 'split') {
    if (typeof b.requestKey !== 'string' || !KEY_RE.test(b.requestKey)) return { error: 'מפתח הבקשה אינו תקין' }
    if (!Array.isArray(b.children) || b.children.length > 12) return { error: 'רשימת משימות המשנה אינה תקינה' }
    const children = []
    for (const c of b.children) {
      if (!c || typeof c !== 'object' || !repoOk(c.repo) || typeof c.title !== 'string' || typeof c.scope !== 'string' || c.scope.length > 20000) return { error: 'משימת משנה לא תקינה' }
      const list = (x) => (x == null ? [] : Array.isArray(x) && x.length <= 20 && x.every((s) => typeof s === 'string' && s.length <= 100) ? x : null)
      const assignees = list(c.assignees); const labels = list(c.labels); const dependsOn = list(c.dependsOn)
      if (!assignees || !labels || !dependsOn || (c.key != null && !/^[A-Za-z0-9_-]{1,30}$/.test(c.key)) || (c.targetVersion != null && typeof c.targetVersion !== 'string')) return { error: 'משימת משנה לא תקינה' }
      children.push({ key: c.key, repo: c.repo, title: c.title, scope: c.scope, assignees, labels, dependsOn, targetVersion: c.targetVersion ?? null })
    }
    return { repo: b.repo, number: b.number, requestKey: b.requestKey, children }
  }
  if (op === 'split-abandon') return typeof b.requestKey === 'string' && KEY_RE.test(b.requestKey) ? { repo: b.repo, number: b.number, requestKey: b.requestKey } : { error: 'מפתח הבקשה אינו תקין' }
  return { repo: b.repo, number: b.number } // parent-close-check
}

/**
 * @param {{ request: Request, body: any }} req
 * @param {{
 *   env?: object, getSession: () => Promise<any>, loadUser: (u:any) => Promise<any>, getIdentity: (u:any) => Promise<{login:string}|null>,
 *   github: ReturnType<import('./github.js').createTransferGithub> | null, store: any,
 *   reports?: { byLocation?: (repo:string, number:number) => Promise<{reportId:string, history:{repo:string, number:number, movedAt?:string}[]}|null>,
 *               verificationData?: (snapshot:object, location:{repo:string, number:number}) => Promise<{report:object|null, notifications:object[], bystander:object|null}> },
 *   rateLimit?: (userId: string) => Promise<{ ok: boolean, retryAfter?: number }>,
 *   logger?: { info: Function, warn: Function }, now?: () => number,
 * }} deps
 * @returns {Promise<{ status: number, body: object }>}
 */
export async function handleTransferOperation({ request, body }, deps) {
  const env = deps.env || process.env
  const logger = deps.logger || console
  const now = deps.now || Date.now
  if (!isTransferEnabled(env)) return fail(404, 'not_found')
  if (!checkSameOrigin(request, env).ok) return fail(403, 'csrf_rejected')
  const session = await deps.getSession()
  if (!session?.user?.id) return fail(401, 'unauthorized')
  const op = typeof body?.op === 'string' && TRANSFER_OPS.includes(body.op) ? body.op : null
  const audit = { kind: `transfer:${op ?? 'unknown'}`, actor: String(session.user.id), actorKind: 'human-via-site', origin: 'site' }
  const done = async (res, extra = {}) => {
    const entry = { ...audit, ...extra, outcome: res.body.result || res.body.error || String(res.status) }
    await writeAudit({ store: deps.store, logger, now }, entry)
    return res
  }
  const user = await deps.loadUser(session.user)
  if (!user || !hasAppReportsAccess(user)) return done(fail(403, 'forbidden_role'))
  if (deps.rateLimit) {
    const rl = await deps.rateLimit(String(session.user.id))
    if (!rl.ok) return done({ ...fail(429, 'rate_limited', { message: 'יותר מדי פעולות בזמן קצר. נסו שוב בעוד רגע.', retryAfter: rl.retryAfter }), headers: { 'retry-after': String(rl.retryAfter) } })
  }
  if (!op) return done(fail(400, 'unknown_op'))
  if (FEATURE_OF[op] && !isTransferFeatureEnabled(FEATURE_OF[op], env)) return done(fail(403, 'feature_disabled'))
  const v = validateInput(op, body)
  if (v.error) return done(fail(400, 'invalid_input', { message: v.error }))
  if (!deps.github || !deps.store) return done(fail(503, 'not_configured'))
  const identity = await deps.getIdentity(session.user)
  if (!identity?.login) return done(fail(403, 'github_not_linked'))
  audit.itemKey = `${v.repo}#${v.number}`
  audit.actor = identity.login
  const gh = deps.github

  const need = async (repos, level) => {
    for (const r of repos) {
      const have = await gh.permission(r, identity.login)
      if (!permissionAtLeast(have, level)) return fail(403, 'github_permission', { repo: r, need: level })
    }
    return null
  }
  // הפניה לפריט אחר (PR מקושר, משימת משנה, מיקום קודם) נקראת בטוקן השירות, ולכן מוצגת רק אם לחשבון המקושר יש גישה למאגר שלה
  const readable = new Map()
  const canRead = (repo) => {
    const k = String(repo).toLowerCase()
    if (k === v.repo.toLowerCase()) return true
    if (!readable.has(k)) readable.set(k, gh.permission(repo, identity.login).then((have) => permissionAtLeast(have, 'read')))
    return readable.get(k)
  }
  const splitReadable = async (list, repoOf) => {
    const flags = await Promise.all(list.map((x) => canRead(repoOf(x))))
    return { seen: list.filter((_, i) => flags[i]), hidden: flags.filter((f) => !f).length }
  }
  const githubFailure = (error) => {
    const info = githubErrorInfo(error)
    const { title, description } = describeGithubError(info)
    return fail(info.kind === 'rate-limit' ? 429 : 502, `github_${info.kind}`, { message: `${title}. ${description}` })
  }
  const writeDryRun = isTransferDryRun(env) || body.dryRun === true || !actionsWriteToken(env)

  try {
    // Authorize before fetching facts with the service token, including previews.
    const sourceDenied = await need([v.repo], 'read')
    if (sourceDenied) return done(sourceDenied)
    // After a transfer GraphQL no longer finds the issue in the original repository.
    // Verification resolves the saved source location instead of requiring that old issue to exist.
    const source = op === 'transfer-verify' ? null : await gh.loadIssueFacts(v.repo, v.number)
    if (!source && op !== 'transfer-verify') return done(fail(404, 'issue_not_found'))

    // ===== העברה: תצוגה מקדימה ואימות =====
    if (op === 'transfer-preview') {
      const targetDenied = await need([v.targetRepo], 'read')
      if (targetDenied) return done(targetDenied)
      const target = await gh.loadRepoFacts(v.targetRepo, { assigneesToCheck: source.assignees })
      const [src, tgt] = [await gh.permission(v.repo, identity.login), await gh.permission(v.targetRepo, identity.login)]
      const report = await deps.reports?.byLocation?.(v.repo, v.number)
      const { seen: linkedPrs } = await splitReadable(source.linkedPrs || [], (p) => p.key.slice(0, p.key.lastIndexOf('#')))
      const history = await Promise.all((report?.history || []).map(async (h) => (await canRead(h.repo) ? h : { ...h, repo: null, number: null })))
      // ראיית הפיילוט שנרשמה במסד (לא דגל סביבה): כשל בקריאתה = אין ראיה
      const pilotEvidence = await loadPilotEvidence({ store: deps.store }).catch(() => null)
      const preview = buildTransferPreview({
        source: { ...source, linkedPrs, reportLink: report ? { reportId: report.reportId } : null },
        target, viewer: { login: identity.login, sourcePermission: src, targetPermission: tgt }, history, env, now: now(), pilotEvidence,
      })
      const snapshotKey = `s${sha([source.nodeId, preview.snapshot.historyLength, v.targetRepo]).slice(0, 40)}`
      // מצב הדיווח לפני ההעברה (ספירות וחתימה בלבד) — בסיס ההשוואה של transfer-verify; בלעדיו האימות נכשל סגור (report_data_missing)
      const reportBaseline = report ? await deps.reports?.verificationBaseline?.(report.reportId, { targetRepo: v.targetRepo, sourceNumber: v.number }) ?? null : null
      await deps.store.insertIfAbsent(SNAP_NS, snapshotKey, { ...preview.snapshot, reportBaseline }, { ttlMs: SNAP_TTL })
      return done({ status: 200, body: { ok: true, result: 'preview', message: preview.canProceed ? 'תצוגה מקדימה להעברה. אין כתיבה.' : 'ההעברה חסומה. ראו את הסיבות.', preview, snapshotKey } }, { dryRun: true, planned: preview.blockers.length })
    }
    if (op === 'transfer-verify') {
      const rec = await deps.store.get(SNAP_NS, v.snapshotKey)
      if (!rec) return done(fail(404, 'snapshot_missing'))
      const snap = rec.value
      if (snap.sourceRepo.toLowerCase() !== v.repo.toLowerCase() || snap.sourceNumber !== v.number) return done(fail(409, 'conflict'))
      const targetDenied = await need([snap.expected.targetRepo], 'read')
      if (targetDenied) return done(targetDenied)
      const loc = await gh.resolveIssueLocation(snap.sourceRepo, snap.sourceNumber)
      if (loc) {
        // בלי שם המאגר: ה-issue הגיע למקום שהחשבון המקושר לא רשאי לראות
        if (await need([loc.repo], 'read')) return done(fail(403, 'location_not_visible'))
      }
      const after = loc ? await gh.loadIssueFacts(loc.repo, loc.number) : null
      const data = snap.reportId ? await deps.reports?.verificationData?.(snap, loc) : null
      if (snap.reportId && !data) return done(fail(503, 'report_data_missing'))
      const result = verifyTransferOutcome({
        expected: snap.expected,
        before: { repo: snap.sourceRepo, number: snap.sourceNumber, nodeId: snap.sourceNodeId, commentsCount: snap.expected.commentsCount, report: data?.before ?? null },
        after: { issue: after, oldUrlRedirectsTo: loc ?? null, report: data?.report, notifications: data?.notifications, bystander: data?.bystander },
      })
      // ראיית פיילוט: רק אימות מלא על דיווח בדיקה בין מאגרי בדיקה נרשם במסד (דגל סביבה אינו הוכחה); ראו pilotEvidence.js
      const pilotEvidence = await recordPilotEvidence({ store: deps.store, env, snapshotKey: v.snapshotKey, snapshot: snap, location: loc, verification: result, actor: identity.login, now }).catch(() => ({ recorded: false, reason: 'store_error' }))
      return done({ status: 200, body: { ok: true, result: 'verification', message: result.ok ? 'האימות עבר.' : 'האימות לא עבר במלואו. ראו את הבדיקות.', verification: result, location: loc, pilotEvidence } }, { dryRun: true })
    }

    // ===== שכפול =====
    if (op === 'clone-preview' || op === 'clone') {
      const denied = await need([v.repo], 'triage') || await need([v.targetRepo], 'triage')
      if (denied) return done(denied)
      const target = await gh.loadRepoFacts(v.targetRepo, { assigneesToCheck: [...source.assignees, ...(v.edits.assignees || [])] })
      let existingClone = null
      if (op === 'clone-preview') {
        const probe = buildClonePlan({ source, target, edits: v.edits, ordinal: v.ordinal })
        const run = await loadRun({ store: deps.store, runKey: `clone:${probe.cloneKey}` })
        const made = run?.steps?.create
        if (run && made?.status === 'done') existingClone = { number: made.result.number, url: made.result.url }
      }
      const plan = buildClonePlan({ source, target, edits: v.edits, ordinal: v.ordinal, existingClone })
      const digest = sha({ d: plan.draft, k: plan.cloneKey, b: plan.blockers.map((x) => x.code) })
      if (op === 'clone-preview') return done({ status: 200, body: { ok: true, result: 'preview', message: plan.ok ? 'תצוגה מקדימה לשכפול. אין כתיבה.' : 'השכפול חסום. ראו את הסיבות.', plan, digest } }, { dryRun: true, planned: plan.steps.length })
      if (body.digest != null && body.digest !== digest) return done(fail(409, 'conflict'))
      if (!plan.ok) return done(fail(409, 'blocked', { blockers: plan.blockers }))
      if (writeDryRun) return done({ status: 200, body: { ok: true, result: 'dry-run', message: 'תוכנית בלבד — לא נשלח דבר ל-GitHub.', plan, digest } }, { dryRun: true, planned: plan.steps.length })
      if (typeof body.digest !== 'string') return done(fail(400, 'digest_required'))
      const scope = realWriteScope([v.repo, v.targetRepo], env)
      if (!scope.allowed) return done(fail(403, 'write_scope', { message: scope.he }))
      const r = await executeClone({ plan, github: gh, store: deps.store, now, owner: `${identity.login}:${now()}`, shouldAbort: () => !realWriteScope([v.repo, v.targetRepo], deps.env || process.env).allowed })
      return done(execResult(r, 'שכפול'), { dryRun: false, planned: plan.steps.length })
    }

    // ===== פיצול =====
    if (op === 'parent-close-check') {
      const { seen: subs, hidden } = await splitReadable(await gh.listSubIssues(v.repo, v.number), (s) => s.repo)
      const children = subs.map((s) => ({ key: `${s.repo}#${s.number}`, state: s.state, stateReason: s.stateReason }))
      const visibleVerdict = evaluateParentClose({ children })
      // משימה שאי אפשר לראות: לא נקראת בשמה ולא נספרת, וגם לא נאמר "הכול סגור"
      const verdict = hidden && visibleVerdict.allowed ? { allowed: false, openChildren: [], he: 'אי אפשר לאמת מכאן שכל משימות המשנה סגורות. בדקו ב-GitHub לפני סגירת האב.' } : visibleVerdict
      return done({ status: 200, body: { ok: true, result: 'preview', message: verdict.he, verdict, progress: computeSplitProgress(children) } }, { dryRun: true })
    }
    const denied = await need([v.repo], 'write')
    if (denied) return done(denied)
    if (op === 'split-abandon') {
      // runId נגזר כמו ב-buildSplitPlan
      const runId = createHash('sha256').update(`split|${source.nodeId}|${v.requestKey}`).digest('hex').slice(0, 32)
      if (writeDryRun) return done({ status: 200, body: { ok: true, result: 'dry-run', message: 'תוכנית בלבד: הריצה לא סומנה כנזנחת.' } }, { dryRun: true })
      const r = await abandonRun({ store: deps.store, runKey: `split:${runId}`, now })
      return done({ status: r.ok ? 200 : 404, body: { ok: r.ok, result: r.ok ? 'abandoned' : 'not_found', message: r.ok ? 'הריצה סומנה כנזנחת. מה שכבר נוצר נשאר ב-GitHub לטיפול ידני.' : 'לא נמצאה ריצה.', created: r.created } }, { dryRun: false })
    }
    const repos = [...new Set(v.children.map((c) => c.repo))]
    const denied2 = await need(repos.filter((r) => r.toLowerCase() !== v.repo.toLowerCase()), 'triage')
    if (denied2) return done(denied2)
    const targets = {}
    for (const r of repos) targets[r] = await gh.loadRepoFacts(r, { assigneesToCheck: v.children.filter((c) => c.repo === r).flatMap((c) => c.assignees) })
    const existing = await gh.listSubIssues(v.repo, v.number)
    const plan = buildSplitPlan({ parent: { ...source, existingChildren: existing }, children: v.children, targets, requestKey: v.requestKey })
    const digest = sha({ planHash: plan.planHash, c: plan.children.map((c) => [c.key, c.repo, c.title, c.body, c.assignees, c.milestone]), r: plan.runId, b: plan.blockers.map((x) => x.code) })
    if (op === 'split-preview') return done({ status: 200, body: { ok: true, result: 'preview', message: plan.ok ? 'תצוגה מקדימה לפיצול. אין כתיבה.' : 'הפיצול חסום. ראו את הסיבות.', plan, digest } }, { dryRun: true, planned: plan.steps.length })
    if (body.digest != null && body.digest !== digest) return done(fail(409, 'conflict'))
    if (!plan.ok) return done(fail(409, 'blocked', { blockers: plan.blockers }))
    if (writeDryRun) return done({ status: 200, body: { ok: true, result: 'dry-run', message: 'תוכנית בלבד — לא נשלח דבר ל-GitHub.', plan, digest } }, { dryRun: true, planned: plan.steps.length })
    if (typeof body.digest !== 'string') return done(fail(400, 'digest_required'))
    const scope = realWriteScope([v.repo, ...repos], env)
    if (!scope.allowed) return done(fail(403, 'write_scope', { message: scope.he }))
    const r = await executeSplit({ plan, github: gh, store: deps.store, now, owner: `${identity.login}:${now()}`, shouldAbort: () => !realWriteScope([v.repo, ...repos], deps.env || process.env).allowed })
    return done(execResult(r, 'פיצול'), { dryRun: false, planned: plan.steps.length })
  } catch (error) {
    return done(githubFailure(error))
  }
}

/** תוצאת ביצוע (journal) → תשובת API בעברית */
function execResult(r, label) {
  const base = { ok: true, state: r.state, children: r.children, clone: r.clone, needsManual: r.needsManual, aborted: r.aborted === true || undefined }
  switch (r.state) {
    case 'done': return { status: 200, body: { ...base, result: 'done', message: `${label}: בוצע.` } }
    case 'replayed': return { status: 200, body: { ...base, result: 'replayed', message: `${label}: הבקשה כבר בוצעה. לא נשלח דבר נוסף.` } }
    case 'partial': if (r.aborted) return { status: 207, body: { ...base, result: 'partial', message: `${label}: הופסק באמצע (מתג חירום או שינוי בהיקף הכתיבה). מה שכבר נוצר נשאר; אפשר להמשיך באותה בקשה אחרי שהכתיבה מותרת שוב.`, resumable: true } }
      return { status: 207, body: { ...base, result: 'partial', message: `${label}: בוצע בחלקו. המצב נשמר; אפשר להמשיך באותה בקשה והחסר יושלם בלי ליצור שוב מה שנוצר.`, resumable: true } }
    case 'in_progress': return { status: 409, body: { ok: false, error: 'action_in_progress', result: 'in_progress', message: `${label} כבר מתבצע. המתינו וראו את התוצאה.` } }
    case 'abandoned': return { status: 409, body: { ok: false, error: 'abandoned', result: 'abandoned', message: 'הבקשה הזו נזנחה. פותחים בקשה חדשה.' } }
    case 'blocked': return { status: 409, body: { ok: false, error: 'blocked', message: MESSAGES.blocked, blockers: r.blockers } }
    default: return { status: 409, body: { ok: false, error: r.state || 'conflict', message: MESSAGES.conflict } }
  }
}
