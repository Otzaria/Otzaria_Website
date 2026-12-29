/**
 * תזמור פעולה אחת של אזור המפתחים — כל השערים בצד השרת, לפי הסדר, ובלי להסתמך על כפתור מוסתר בממשק:
 *
 *  1. מתג ראשי (DEVELOPER_HUB_ACTIONS_ENABLED) — כבוי: 404
 *  2. הגנת CSRF: Origin / Sec-Fetch-Site מאותו אתר (checkSameOrigin, כמו ב-API המתנדבים) — אחרת 403
 *  3. session — אחרת 401;  תפקיד מה-DB (מפתח / מנהל כללי, hasAppReportsAccess) — אחרת 403
 *  4. פעולה מוכרת (400) ומתג הפעולה (403 action_disabled);  אימות קלט (400)
 *  5. חשבון GitHub מקושר (403 github_not_linked, לפי githubId) → ה-login הנוכחי מ-GET /user/{id}, והרשאה שלו במאגר
 *     (טרייה מ-GitHub, 403 github_permission) — לפני שמוחזר כל פרט על ה-issue; בהעברה — גם במאגר היעד החדש
 *  6. idempotency: מפתח חובה לכתיבה; claim משותף ב-MongoDB, קשור למשתמש/קלט/מצב dry-run; הרשאה נבדקת גם בחזרה
 *  7. זיהוי שינוי: expected (הערך שהמשתמש ראה) מול המצב הנוכחי ב-GitHub — שונה: 409 conflict ("שונה בידי מישהו אחר");
 *     כבר בערך הרצוי: noop בלי כתיבה
 *  8. dry-run (ברירת המחדל, או dryRun:true, או אין טוקן כתיבה; בהעברה גם DEVELOPER_HUB_TRANSFER_DRY_RUN): מחזיר את התוכנית
 *     המדויקת בלי לשלוח. העברה אמיתית: רק במאגרי הבדיקה המיועדים או עם DEVELOPER_HUB_TRANSFER_PRODUCTION_WRITES (403 write_scope)
 *  9. ביצוע; יומן פעולות לכל תוצאה: deps.logger (JSON מובנה, pm2) + deps.audit.write (שמירה ב-MongoDB, best-effort)
 *
 * הגבלת קצב למשתמש (deps.rateLimit) — מיד אחרי session ותפקיד: 429 + Retry-After.
 *
 * TOCTOU: הרשאת ה-GitHub של המבצע נבדקת (שלב 5) לפני הכתיבה, אבל הכתיבה עצמה נעשית בטוקן השירות המשותף. אם ההרשאה
 * נשללה בין הבדיקה לכתיבה (שניות ספורות; כולל משך ביצוע ה-mutations), הפעולה עדיין תבוצע. זה חלון מוכר ומכוון — GitHub
 * לא מציע בדיקה אטומית של הרשאת משתמש אחר יחד עם כתיבה בטוקן אחר; החלון מצומצם ע"י בדיקה טרייה בכל בקשה (בלי מטמון)
 * ובלי retry אוטומטי, ונשאר תיעוד מלא ביומן (actorLogin/actorGithubId) לבירור בדיעבד.
 */
import { hasAppReportsAccess } from '../roles.js'
import { checkSameOrigin } from '../corrections/http.js'
import { describeGithubError, githubErrorInfo } from '../devhub/githubErrors.js'
import { isTransferDryRun, realWriteScope } from '../devhub/transfer/flags.js'
import { evaluateTransferGate } from '../devhub/transfer/gate.js'
import { ACTIONS, permissionAtLeast } from './definitions.js'
import { actionsWriteToken, isActionEnabled, isActionsEnabled, isDryRunForced } from './flags.js'

const KEY_RE = /^[A-Za-z0-9_-]{8,100}$/
const PROJECT_ACTIONS = new Set(['set-area', 'set-status', 'triage-decision', 'add-to-project'])

const MESSAGES = {
  not_found: 'לא נמצא',
  csrf_rejected: 'הבקשה נדחתה: היא לא נשלחה מתוך האתר.',
  unauthorized: 'יש להתחבר.',
  forbidden_role: 'הפעולות פתוחות למפתחים ולמנהל כללי בלבד.',
  unknown_action: 'פעולה לא מוכרת.',
  action_disabled: 'הפעולה הזו כבויה באתר.',
  not_configured: 'החיבור ל-GitHub לא הוגדר בשרת.',
  github_not_linked: 'כדי לבצע פעולה צריך חשבון GitHub מקושר לחשבון באתר.',
  github_permission: 'לחשבון ה-GitHub המקושר אין הרשאה מספיקה במאגר הזה.',
  issue_not_found: 'ה-issue לא נמצא.',
  report_not_found: 'הדיווח לא נמצא.',
  moved: 'ה-issue כבר הועבר למאגר אחר.',
  conflict: 'הערך שונה בידי מישהו אחר מאז שהדף נטען. רעננו את הדף ובדקו שוב לפני שמשנים.',
  transfer_blocked: 'דיווח מהתוכנה חסום להעברה עד שתיקון ההעברה באתר (Otzaria_Website#322) ייפרס ויאומת בפיילוט, ויהיה דגל מפורש של הבעלים.',
  report_not_pending: 'הדיווח כבר נפתח או קושר ל-issue, ולכן אי אפשר לקשר אותו מכאן.',
  repo_mismatch: 'אפשר לקשר את הדיווח רק ל-issue במאגר של המוצר שלו.',
  project_meta: 'לא נמצאו השדות של לוח העבודה ב-GitHub.',
  effort_meta: 'לא נמצאה אפשרות תקינה לשדה Effort ב-GitHub. בדקו את הגדרות השדה ואת הרשאות הקריאה.',
}
/** Upstream error text goes to the server log and the audit collection: strip anything that looks like a GitHub credential. */
const redactSecrets = (text) => String(text || '').replace(/(?:Bearer|token)\s+\S+|\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]+/gi, '[redacted]')
const fail = (status, error, extra = {}) => ({ status, body: { ok: false, error, message: MESSAGES[error] || error, ...extra } })

/** Idempotency is scoped to this server process. Pending entries cannot expire or be evicted. */
export function createIdempotencyStore({ ttlMs = 10 * 60_000, max = 1000, now = Date.now } = {}) {
  const map = new Map()
  return {
    async run(key, fingerprint, perform) {
      for (const [k, e] of map) if (!e.pending && e.expires <= now()) map.delete(k)
      const hit = map.get(key)
      if (hit) {
        if (hit.fingerprint !== fingerprint) return fail(409, 'idempotency_conflict', { message: 'מפתח הבקשה כבר שימש לפעולה אחרת. שלחו בקשה חדשה.' })
        const prev = await hit.promise
        return { status: prev.status, body: { ...prev.body, replay: true } }
      }
      if (map.size >= max) {
        const oldest = [...map].find(([, e]) => !e.pending)
        if (!oldest) return fail(503, 'busy', { message: 'יש פעולות רבות בביצוע. נסו שוב בעוד רגע.' })
        map.delete(oldest[0])
      }
      const entry = { fingerprint, pending: true, expires: Infinity }
      // Promise.resolve defers perform until the entry is registered.
      entry.promise = Promise.resolve().then(perform).catch(() => fail(502, 'execution_unknown', {
        uncertain: true,
        message: 'לא ניתן לאמת אם הפעולה הושלמה. בדקו ב-GitHub לפני ניסיון חדש.',
      })).then((res) => {
        entry.pending = false
        // כשל חד-משמעי לפני כתיבה (לא uncertain, 429/5xx): משחררים את המפתח כדי שניסיון חוזר יעבוד
        if (!res.body?.uncertain && (res.status >= 500 || res.status === 429)) map.delete(key)
        else entry.expires = now() + ttlMs
        return res
      })
      map.set(key, entry)
      return entry.promise
    },
  }
}

/**
 * האם ייתכן שכתיבה בוצעה (בחלקה) — רק אז נועלים את מפתח ה-idempotency ומזהירים "ייתכן שבוצעה בחלקה".
 * שגיאה בשלב קריאה/תכנון, או דחייה מפורשת של GitHub (4xx / מגבלת קצב / טוקן חסר) כבר בצעד הראשון — לא נכתב דבר,
 * ולכן אפשר לנסות שוב. בטוח רק ההפך: צעדים קודמים הצליחו, או תשובה עמומה (timeout, status 0, 5xx, תשובה פגומה).
 */
export function writeMayHaveHappened(phase, error) {
  if (phase === 'read') return false
  if (phase === 'post') return true
  if (error?.stepsDone > 0) return true
  if (error?.kind === 'rate-limit') return false
  if (error?.kind === 'auth' && error?.status === 0) return false // אין טוקן כתיבה — לא נשלחה בקשה
  const status = error?.status
  return !(Number.isInteger(status) && status >= 400 && status < 500)
}

/** התוכנית כפי שמוחזרת ב-dry-run: הצעדים עם השאילתות והמשתנים המדויקים */
const planView = (steps) => steps.map((s) => (s.kind === 'site'
  ? { kind: 'site', op: s.op, description: s.description, reportId: s.reportId, issueNumber: s.issueNumber }
  : s.kind === 'rest'
    ? { kind: 'rest', method: s.method, path: s.path, body: s.body ?? null, description: s.description }
    : { kind: 'graphql', query: s.query, variables: s.variables, description: s.description }))

/**
 * @param {{ request: Request, body: any }} req
 * @param {{
 *   env?: object, getSession: () => Promise<any>, loadUser: (sessionUser:any) => Promise<any>,
 *   getIdentity: (sessionUser:any) => Promise<{login:string}|null>,
 *   github: ReturnType<import('./github.js').createActionsGithub> | null,
 *   reports?: { load: (reportId:string) => Promise<any>, link: (args:any) => Promise<boolean> },
 *   transferPilot?: { load: () => Promise<{ ok: boolean }|null> },
 *   rateLimit?: (userId: string) => Promise<{ ok: boolean, retryAfter?: number }>, audit?: { write: (entry: object) => Promise<any> },
 *   idempotency?: ReturnType<typeof createIdempotencyStore>, logger?: { info: Function, warn: Function },
 * }} deps
 * @returns {Promise<{ status: number, body: object }>}
 */
export async function handleDevhubAction({ request, body }, deps) {
  const env = deps.env || process.env
  const logger = deps.logger || console
  if (!isActionsEnabled(env)) return fail(404, 'not_found')
  const origin = checkSameOrigin(request, env)
  if (!origin.ok) return fail(403, 'csrf_rejected', { reason: origin.reason })
  const session = await deps.getSession()
  if (!session?.user?.id) return fail(401, 'unauthorized')

  // יומן: ללא טוקנים/סודות; idempotencyKey הוא מזהה אקראי של הלקוח (לא סוד); ערכים — רק current/desired של השדה
  // שהפעולה משנה (תווית/תחום/סטטוס/עדיפות/שיוך) ומקוצצים.
  const audit = {
    action: typeof body?.action === 'string' ? body.action.slice(0, 100) : null, actorUserId: String(session.user.id), actorKind: deps.actorKind === 'automation' ? 'automation' : 'human-via-site', actorLogin: null,
    repo: typeof body?.repo === 'string' ? body.repo.slice(0, 100) : null, number: Number.isSafeInteger(body?.number) ? body.number : null,
    reportId: typeof body?.reportId === 'string' ? body.reportId.slice(0, 100) : null,
    idempotencyKey: typeof body?.idempotencyKey === 'string' ? body.idempotencyKey.slice(0, 100) : null,
    dryRun: null,
  }
  const clip = (x) => { try { return JSON.parse(JSON.stringify(x ?? null, (_k, val) => (typeof val === 'string' && val.length > 300 ? val.slice(0, 300) : val))) } catch { return null } }
  const finish = (res, extra = {}) => {
    const entry = { ...audit, ...extra, status: res.status, outcome: res.body.result || res.body.error, replay: Boolean(res.body.replay), uncertain: Boolean(res.body.uncertain), at: new Date().toISOString() }
    if (entry.current === undefined && res.body.current !== undefined) entry.current = clip(res.body.current)
    if (entry.desired === undefined && res.body.desired !== undefined) entry.desired = clip(res.body.desired)
    // שמירה ב-DB — best-effort: כשל ביומן לא מפיל ולא משנה את תוצאת הפעולה (נשאר ביומן השרת)
    try { Promise.resolve(deps.audit?.write(entry)).catch(() => logger.warn('[devhub-action] audit persist failed')) } catch { logger.warn('[devhub-action] audit persist failed') }
    if (res.status >= 400) logger.warn('[devhub-action]', JSON.stringify(entry))
    else logger.info('[devhub-action]', JSON.stringify(entry))
    return res
  }

  const user = await deps.loadUser(session.user)
  // משתמש שנמחק מה-DB מאז שה-session הונפק: 401 (כמו src/lib/corrections/http.js), לא 403
  if (!user) return finish(fail(401, 'unauthorized'))
  if (!hasAppReportsAccess(user)) return finish(fail(403, 'forbidden_role'))
  if (deps.rateLimit) {
    const rl = await deps.rateLimit(session.user.id)
    if (!rl.ok) return finish({ ...fail(429, 'rate_limited', { message: 'יותר מדי פעולות בזמן קצר. נסו שוב בעוד רגע.', retryAfter: rl.retryAfter }), headers: { 'retry-after': String(rl.retryAfter) } })
  }
  const def = typeof body?.action === 'string' && Object.hasOwn(ACTIONS, body.action) ? ACTIONS[body.action] : null
  if (!def) return finish(fail(400, 'unknown_action'))
  if (!isActionEnabled(def.id, env)) return finish(fail(403, 'action_disabled'))
  if (body.idempotencyKey != null && (typeof body.idempotencyKey !== 'string' || !KEY_RE.test(body.idempotencyKey))) return finish(fail(400, 'invalid_input', { message: 'מפתח הבקשה אינו תקין' }))
  const v = def.validate(body)
  if (v.error) return finish(fail(400, 'invalid_input', { message: v.error }))
  if (!deps.github) return finish(fail(503, 'not_configured'))
  // ההרשאה נקבעת לפי המזהה המספרי היציב (id) — ה-login ניתן לשינוי וניתן לתפיסה בידי אחר
  const identity = await deps.getIdentity(session.user)
  if (!Number.isSafeInteger(identity?.id) || identity.id <= 0) return finish(fail(403, 'github_not_linked'))
  audit.actorGithubId = identity.id

  const githubFailure = (error, uncertain = false) => {
    const info = githubErrorInfo(error)
    const { title, description } = describeGithubError(info)
    return finish({ status: info.kind === 'rate-limit' ? 429 : 502, body: { ok: false, error: `github_${info.kind}`, message: `${title}. ${description}${uncertain ? ' ייתכן שהפעולה בוצעה בחלקה. בדקו ב-GitHub לפני ניסיון חדש.' : ''}`, uncertain, resetAt: info.resetAt } }, { githubError: def.id === 'add-comment' ? '[comment-error]' : redactSecrets(error?.message).slice(0, 200) })
  }

  // העברה כפופה גם למתגי כלי ההעברה (כמו שכפול ופיצול): בלי DEVELOPER_HUB_TRANSFER_DRY_RUN=0 היא תוכנית בלבד
  const dryRun = isDryRunForced(env) || body.dryRun === true || !actionsWriteToken(env) || (def.id === 'approve-transfer' && isTransferDryRun(env))
  audit.dryRun = dryRun
  const key = body.idempotencyKey ? `${session.user.id}:${dryRun ? 'preview' : 'write'}:${body.idempotencyKey}` : null
  const fingerprint = JSON.stringify({ action: def.id, actorGithubId: identity.id, ...v })

  try {
    // ===== ה-login הנוכחי לפי המזהה היציב — נכשל סגור: חשבון שנמחק/לא ידוע = לא מקושר =====
    const login = await deps.github.loginForId(identity.id)
    if (!login) return finish(fail(403, 'github_not_linked'))
    audit.actorLogin = login

    // ===== המאגר שעליו נבדקת ההרשאה — ההרשאה נבדקת לפני שמוחזר כל פרט על ה-issue/הדיווח =====
    // (אחרת 404/409 ו-"current" היו מדליפים קיום ופרטים על מאגרים פרטיים לגורם בלי הרשאה)
    let state
    let repo
    let report = null
    if (def.target === 'report') {
      report = await deps.reports?.load(v.reportId)
      if (!report) return finish(fail(404, 'report_not_found'))
      const [owner, name] = String(report.repo).split('/')
      if (owner !== 'Otzaria' || !name) return finish(fail(400, 'repo_mismatch'))
      repo = name
    } else {
      repo = v.repo
    }

    // ===== הרשאה ב-GitHub של החשבון המקושר — במאגר, ובהעברה גם ביעד =====
    const have = await deps.github.permission(repo, login)
    if (!permissionAtLeast(have, def.permission)) return finish(fail(403, 'github_permission', { repo, need: def.permission }))
    if (def.secondRepo) {
      const target = v[def.secondRepo]
      const haveTarget = await deps.github.permission(target, login)
      if (!permissionAtLeast(haveTarget, def.permission)) return finish(fail(403, 'github_permission', { repo: target, need: def.permission }))
    }

    // ===== המצב הנוכחי (טרי) =====
    if (report) {
      if (!report.pending) return finish(fail(409, 'report_not_pending', { current: report.issueNumber ?? null }))
      const issue = await deps.github.loadIssueState(repo, v.number)
      if (!issue) return finish(fail(404, 'issue_not_found'))
      if ((issue.repo && issue.repo.toLowerCase() !== repo.toLowerCase()) || (issue.repoOwner && issue.repoOwner.toLowerCase() !== 'otzaria') || issue.number !== v.number) return finish(fail(409, 'moved'))
      state = { repo: report.repo, issueNumber: report.issueNumber ?? null }
    } else {
      state = def.id === 'add-comment' && v.kind === 'pr' ? await deps.github.loadPrCommentState?.(repo, v.number) : await deps.github.loadIssueState(repo, v.number)
      if (!state) return finish(fail(404, 'issue_not_found'))
      if ((state.repo && state.repo.toLowerCase() !== repo.toLowerCase()) || (state.repoOwner && state.repoOwner.toLowerCase() !== 'otzaria') || state.number !== v.number) return finish(fail(409, 'moved'))
    }
    if (state.archived) return finish(fail(403, 'github_permission', { message: 'מאגר בארכיון אינו ניתן לשינוי.' }))
    if (def.id === 'add-comment' && state.locked) return finish(fail(403, 'github_permission', { message: 'הדיון נעול לתגובות.' }))
    if (def.id === 'link-reference') {
      // ההפניה כותבת שם מאגר אחר בתגובה: אסור לחשוף קיום מאגר שהמבצע עצמו לא רואה (לא נבדק קיום הפריט: loadIssueState לא מכסה PR)
      const refRepo = String(v.reference).split('#')[0]
      if (!permissionAtLeast(await deps.github.permission(refRepo, login), 'read')) return finish(fail(404, 'issue_not_found', { message: 'ההפניה לא נמצאה.' }))
    }
    if (def.secondRepo) {
      state.targetRepositoryId = await deps.github.repositoryId(v[def.secondRepo])
      if (!state.targetRepositoryId) return finish(fail(404, 'issue_not_found', { message: 'מאגר היעד לא נמצא.' }))
    }

    // Reserve before planning/writing: concurrent retries share one execution. Permissions above stay fresh.
    const perform = async () => {
      // read: לפני כל כתיבה; write: בתוך execute; post: אחרי שצעדי GitHub הושלמו (למשל קישור הדיווח באתר)
      let phase = 'read'
      try {
        // ===== שינוי בידי מישהו אחר / כבר בערך הרצוי =====
        const current = def.current(state)
        audit.current = clip(current)
        const expectedOk = def.compareExpected ? def.compareExpected(v.expected, current) : def.same(v.expected ?? null, current)
        if (!expectedOk) return finish(fail(409, 'conflict', { current }))
        const desired = def.desired(v, state)
        audit.desired = def.id === 'add-comment' ? '[comment]' : clip(desired)
        if (def.same(current, desired)) {
          const res = { status: 200, body: { ok: true, result: 'noop', message: 'הערך כבר כזה — לא נשלח דבר.', current } }
          return finish(res)
        }
        if (def.id === 'approve-transfer') {
          // השער הקשיח (52 §4): דיווח אמיתי (תווית או קישור דיווח) מועבר רק כשהתיקון נפרס, אומת בפיילוט ויש דגל מפורש של הבעלים
          const linked = Boolean(await deps.reports?.byLocation?.(state.repo, state.number))
          // ראיית הפיילוט נקראת ממסד האתר (deps.transferPilot); כשל בקריאה או היעדר התלות = אין ראיה (נכשל סגור)
          const pilotEvidence = await deps.transferPilot?.load?.().catch(() => null) ?? null
          const gate = evaluateTransferGate({ issue: { labels: state.labels, hasReportLink: linked }, sourceRepo: state.repo, targetRepo: v.targetRepo, env, pilotEvidence })
          if (!gate.allowed) return finish(fail(409, 'transfer_blocked', { blockers: gate.blockers }))
        }

        // ===== התוכנית =====
        const ctx = { org: 'Otzaria', actorLogin: login, project: null, effortOptions: null }
        if (PROJECT_ACTIONS.has(def.id) && !(def.id === 'triage-decision' && v.decision === 'reject')) ctx.project = await deps.github.projectMeta()
        if (def.id === 'set-effort') ctx.effortOptions = await deps.github.issueFieldOptions?.() ?? null
        let steps
        try {
          steps = def.plan(state, v, ctx)
        } catch (err) {
          if (err?.code === 'project_meta' || err?.code === 'effort_meta') return finish(fail(502, err.code))
          throw err
        }
        if (dryRun) {
          const res = { status: 200, body: { ok: true, result: 'dry-run', message: 'תוכנית בלבד — לא נשלח דבר ל-GitHub.', plan: planView(steps), current, desired } }
          return finish(res, { dryRun: true, steps: steps.length })
        }

        // העברה אמיתית רק במאגרי הבדיקה שיועדו (מקור ויעד), או אחרי הפעלה מפורשת של כתיבות ייצור
        if (def.id === 'approve-transfer') {
          const scope = realWriteScope([state.repo, v.targetRepo], env)
          if (!scope.allowed) return finish(fail(403, 'write_scope', { message: scope.he }))
        }

        // Every actual write needs a retry key; unkeyed writes cannot be deduplicated.
        if (!key) return finish(fail(400, 'invalid_input', { message: 'לביצוע נדרש מפתח בקשה (idempotencyKey).' }))

        // ===== ביצוע =====
        phase = 'write'
        const done = await deps.github.execute(steps.filter((s) => s.kind !== 'site'))
        phase = 'post'
        for (const s of steps.filter((x) => x.kind === 'site')) {
          if (s.op === 'link-report') {
            const linked = await deps.reports.link({ reportId: s.reportId, issueNumber: s.issueNumber, issueUrl: s.issueUrl })
            if (!linked) return finish(fail(409, 'report_not_pending'))
            done.push(s.description)
          }
        }
        const res = { status: 200, body: { ok: true, result: 'done', message: 'בוצע.', done } }
        return finish(res, { dryRun: false, steps: done.length })
      } catch (error) {
        return githubFailure(error, !dryRun && writeMayHaveHappened(phase, error))
      }
    }
    if (!key || !deps.idempotency) return await perform()
    const result = await deps.idempotency.run(key, fingerprint, perform)
    return result.body.replay || ['idempotency_conflict', 'action_in_progress', 'busy'].includes(result.body.error) ? finish(result, { replay: Boolean(result.body.replay) }) : result
  } catch (error) {
    return githubFailure(error)
  }
}
