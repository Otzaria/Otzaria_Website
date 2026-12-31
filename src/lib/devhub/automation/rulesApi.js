/**
 * שערי השרת של מסך כללי ההקצאה האוטומטית (POST /api/developers/automation/rules), לפי הסדר ובלי להסתמך על כפתור מוסתר:
 *  1. מתג (DEVELOPER_HUB_AUTOMATION_ENABLED + RULES) — כבוי: 404.   2. CSRF (אותו אתר) — אחרת 403.
 *  3. session — אחרת 401.   4. קלט תקין — אחרת 400.   5. תפקיד באתר (מפתח / מנהל כללי, מה-DB) — אחרת 403.
 *  6. חשבון GitHub מקושר — אחרת 403 (הסמכות לכלל נגזרת מההרשאה שלו במאגרים, rules.canManageRule).
 * כלל שמגביל למאגר שהמפתח לא רשאי לראות אינו נראה לו כלל (רשימה, יומן, תצוגה מקדימה, עריכה: כמו כלל שלא קיים), כי הכלל נוקב
 * בשם המאגר. מנהל כללי באתר רואה ומנהל את כולם.
 * פעולות קריאה (list / audit / preview) פתוחות למי שעבר את השערים; יצירה, עריכה, הפעלה, כיבוי ומחיקה — רק בסמכות הכלל
 * (rulesRunner.saveRule / deleteRule בודקים שוב). ההפעלה לא דורסת dry-run: כלל מופעל נשאר "תוכנית בלבד" עד ביטול מפורש,
 * והביצוע עצמו (apply-inventory) כפוף גם למתג RULES, לכיבוי החירום, ל-dry-run הגלובלי ולחבילת הפעולות של #330.
 *
 * החלה על מלאי קיים — שני צעדים נפרדים, שניהם דורשים confirmInventory:true מפורש:
 *   approve-inventory: אישור התצוגה המקדימה המדויקת (digest) — חד-פעמי, בתוקף שעה.
 *   apply-inventory: ביצוע; מבוצע רק אם אושר אותו digest (rulesRunner.applyRules), ולא ב-dry-run.
 */
import { hasAppReportsAccess, isAdmin } from '../../roles.js'
import { checkSameOrigin } from '../../corrections/http.js'
import { saveQueueConfig } from './queueStore.js'
import { writeAudit } from './audit.js'
import { isAutomationDryRun, isAutomationFeatureEnabled } from './flags.js'
import { activeRules, applyRules, approveInventory, deleteRule, listRules, saveRule } from './rulesRunner.js'
import { permissionAtLeast } from '../../devhubActions/definitions.js'
import { canManageRule, previewRules, validateRule } from './rules.js'

export const RULES_OPS = Object.freeze(['list', 'audit', 'save', 'set-enabled', 'delete', 'preview', 'approve-inventory', 'apply-inventory', 'save-queues'])
const ID_RE = /^[a-z0-9][a-z0-9-]{1,48}$/
const MAX_PREVIEW_ITEMS = 200

const STATUS = { invalid: 400, forbidden: 403, not_found: 404, conflict: 409, exists: 409, nothing_to_approve: 409, digest_changed: 409, needs_approval: 409, killed: 423 }
const MESSAGES = {
  not_found: 'לא נמצא',
  csrf_rejected: 'הבקשה נדחתה: היא לא נשלחה מתוך האתר.',
  unauthorized: 'יש להתחבר.',
  forbidden_role: 'המסך פתוח למפתחים ולמנהל כללי בלבד.',
  github_not_linked: 'כדי לנהל כללים צריך חשבון GitHub מקושר לחשבון באתר.',
  not_configured: 'החיבור ל-GitHub או לאחסון לא הוגדר בשרת.',
  confirm_required: 'החלה על מלאי קיים דורשת אישור מפורש (confirmInventory).',
  digest_changed: 'התצוגה המקדימה השתנתה מאז שאושרה (פריטים או כללים השתנו). הריצו תצוגה מקדימה חדשה ואשרו אותה.',
  needs_approval: 'החלה על מלאי קיים דורשת אישור נפרד של התצוגה המקדימה המדויקת הזו.',
  killed: 'כיבוי החירום פעיל: הכללים לא מבוצעים.',
  disabled: 'מנוע הכללים כבוי באתר.',
}
const fail = (status, error, extra = {}) => ({ status, body: { ok: false, error, message: MESSAGES[error] || error, ...extra } })

/** חיתוך התצוגה המקדימה לגודל סביר לשליחה ללקוח; הספירות והחתימה (digest) תמיד על המלא */
export function trimPreview(preview) {
  const items = preview.perItem.map((r) => ({ itemKey: r.itemKey, matched: r.matched, planned: r.planned.map((p) => ({ ruleId: p.ruleId, action: p.action, field: p.field, value: p.value, simulated: p.simulated })), skipped: r.skipped }))
  return { totals: preview.totals, perRule: preview.perRule, digest: preview.digest, items: items.slice(0, MAX_PREVIEW_ITEMS), truncated: items.length > MAX_PREVIEW_ITEMS }
}

/** התצוגה המקדימה בלי אזכור של כללים שהמפתח לא רשאי לראות; הספירות והחתימה נשארות על התוכנית המלאה, שהיא מה שמאושר */
function withoutRules(preview, hidden) {
  if (!hidden.size) return preview
  const shown = (id) => !hidden.has(id)
  const hiddenWord = (w) => hidden.has(w) // "כבר נקבע בכלל <id>"
  const perItem = preview.perItem.map((r) => ({
    ...r, matched: r.matched.filter(shown), planned: r.planned.filter((p) => shown(p.ruleId)), skipped: r.skipped.filter((s) => shown(s.ruleId) && !String(s.he || '').split(' ').some(hiddenWord)),
  })).filter((r) => r.matched.length || r.skipped.length)
  return { ...preview, perItem, perRule: Object.fromEntries(Object.entries(preview.perRule).filter(([id]) => shown(id))) }
}

/**
 * @param {{ request: Request, body: any }} req
 * @param {{ env?: object, getSession: Function, loadUser: Function, getIdentity: Function, store: any, github?: { permission: Function }|null,
 *   loadItems: () => Promise<object[]>, resolveAssignees?: (rules: object[]) => Promise<Record<string, object>>,
 *   runAction?: Function, queues?: object, logger?: any, now?: () => number }} deps
 */
export async function handleRulesRequest({ request, body }, deps) {
  const env = deps.env || process.env
  if (!isAutomationFeatureEnabled('RULES', env)) return fail(404, 'not_found')
  const origin = checkSameOrigin(request, env)
  if (!origin.ok) return fail(403, 'csrf_rejected')
  const session = await deps.getSession()
  if (!session?.user?.id) return fail(401, 'unauthorized')
  const op = typeof body?.op === 'string' && RULES_OPS.includes(body.op) ? body.op : null
  const invalid = (message) => fail(400, 'invalid', { message })
  if (!op) return invalid('פעולה לא מוכרת.')
  if (['set-enabled', 'delete'].includes(op) && (typeof body.id !== 'string' || !ID_RE.test(body.id))) return invalid('מזהה כלל לא תקין.')
  if (['save'].includes(op) && (!body.rule || typeof body.rule !== 'object' || Array.isArray(body.rule))) return invalid('נדרש כלל.')
  if (['save', 'set-enabled', 'delete'].includes(op) && body.expectedVersion != null && !Number.isInteger(body.expectedVersion)) return invalid('גרסת הכלל אינה תקינה.')
  if (['set-enabled', 'delete'].includes(op) && !Number.isInteger(body.expectedVersion)) return invalid('נדרשת גרסת הכלל שהוצגה (expectedVersion), לזיהוי שינוי מקביל.')
  if (op === 'set-enabled' && typeof body.enabled !== 'boolean') return invalid('נדרש enabled (true / false).')
  if (['approve-inventory', 'apply-inventory'].includes(op) && (typeof body.digest !== 'string' || !/^[a-f0-9]{16,64}$/.test(body.digest))) return invalid('נדרשת חתימת התצוגה המקדימה (digest).')
  if (op === 'preview' && body.ruleId != null && (typeof body.ruleId !== 'string' || !ID_RE.test(body.ruleId))) return invalid('מזהה כלל לא תקין.')
  if (!deps.store) return fail(503, 'not_configured')

  const user = await deps.loadUser(session.user)
  if (!user || !hasAppReportsAccess(user)) return fail(403, 'forbidden_role')
  const identity = await deps.getIdentity(session.user)
  if (!identity?.login) return fail(403, 'github_not_linked')

  if (op === 'save-queues') {
    if (!isAdmin(user)) return fail(403, 'forbidden')
    if (!deps.store) return fail(503, 'not_configured')
    const result = await saveQueueConfig(deps.store, { raw: body.queues, expectedVersion: body.expectedVersion, actor: { siteAdmin: true, login: identity.login }, publicRepoNames: deps.publicRepoNames })
    if (result.ok) await writeAudit({ store: deps.store, logger: deps.logger, now: deps.now }, { kind: 'queue-config', actor: identity.login, actorKind: 'human-via-site', outcome: 'saved', detail: { version: result.version } })
    return { status: result.status, body: result }
  }
  if (deps.getQueueConfig) deps = { ...deps, queues: (await deps.getQueueConfig()).queues }
  const permissionCache = new Map()
  async function permissionsFor(repos) {
    const out = {}
    for (const repo of repos) {
      if (!permissionCache.has(repo)) permissionCache.set(repo, deps.github ? await deps.github.permission(repo, identity.login) : null)
      out[repo] = permissionCache.get(repo)
    }
    return out
  }
  const actorFor = async (rules) => ({ login: identity.login, githubId: identity.id, siteAdmin: isAdmin(user), permissionByRepo: await permissionsFor([...new Set(rules.flatMap((r) => r.conditions?.repos || []))]) })
  const runDeps = { store: deps.store, logger: deps.logger, now: deps.now, queues: deps.queues, env, runAction: deps.runAction }
  const canReadRepos = async (repos) => {
    if (isAdmin(user)) return true
    const perms = await permissionsFor(repos)
    return repos.every((r) => permissionAtLeast(perms[r], 'read'))
  }
  const canSeeRule = (rule) => canReadRepos(rule.conditions?.repos || [])
  const hiddenIds = async (rules) => {
    const seen = await Promise.all(rules.map(canSeeRule))
    return new Set(rules.filter((_, i) => !seen[i]).map((r) => r.id))
  }
  const noRule = () => fail(404, 'not_found', { message: 'הכלל לא נמצא.' })
  const withCan = async (rules) => {
    const actor = await actorFor(rules)
    return rules.map((r) => ({ ...r, canManage: canManageRule(actor, r) }))
  }

  try {
    if (op === 'list') {
      const all = activeRules(await listRules(deps.store))
      const hidden = await hiddenIds(all)
      const rules = await withCan(all.filter((r) => !hidden.has(r.id)))
      const globalActor = { siteAdmin: isAdmin(user), permissionByRepo: {} }
      return { status: 200, body: { ok: true, rules, queues: deps.queues || {}, canCreateGlobal: canManageRule(globalActor, { conditions: { repos: [] } }).ok, globalDryRun: isAutomationDryRun(env) } }
    }
    if (op === 'audit') {
      const rows = await deps.store.list('audit', { limit: 200 })
      const hidden = await hiddenIds(await listRules(deps.store)) // כולל כללים שנמחקו
      const entries = []
      for (const v of rows.map((r) => r.value).filter((x) => x.kind === 'rules' || x.kind === 'rules-apply')) {
        if (entries.length === 100) break
        const repo = typeof v.itemKey === 'string' ? v.itemKey.slice(0, v.itemKey.lastIndexOf('#')) : null
        if (!hidden.has(v.ruleId) && (!repo || await canReadRepos([repo]))) entries.push(v)
      }
      return { status: 200, body: { ok: true, entries } }
    }
    if (op === 'save') {
      if (body.expectedVersion != null && typeof body.rule.id === 'string') {
        const old = await deps.store.get('rules', body.rule.id)
        if (old && !await canSeeRule(old.value)) return noRule()
      }
      const actor = await actorFor([{ conditions: { repos: Array.isArray(body.rule.conditions?.repos) ? body.rule.conditions.repos.filter((x) => typeof x === 'string') : [] } }])
      const out = await saveRule(runDeps, { actor, rule: body.rule, expectedVersion: body.expectedVersion ?? null })
      return { status: out.ok ? 200 : STATUS[out.outcome] ?? 409, body: out }
    }
    if (op === 'set-enabled' || op === 'delete') {
      const rec = await deps.store.get('rules', body.id)
      if (!rec || rec.value.deleted || !await canSeeRule(rec.value)) return noRule()
      const actor = await actorFor([rec.value])
      if (op === 'delete') {
        const out = await deleteRule(runDeps, { actor, id: body.id, expectedVersion: body.expectedVersion })
        return { status: out.ok ? 200 : STATUS[out.outcome] ?? 409, body: out }
      }
      // הפעלה אינה מכבה dry-run: dryRun נשאר כפי שהוא, אלא אם נשלח במפורש dryRun:false (ואז עדיין כפוף לשערי הביצוע)
      const next = { ...rec.value, enabled: body.enabled, dryRun: typeof body.dryRun === 'boolean' ? body.dryRun : rec.value.dryRun }
      const out = await saveRule(runDeps, { actor, rule: next, expectedVersion: body.expectedVersion })
      return { status: out.ok ? 200 : STATUS[out.outcome] ?? 409, body: out }
    }

    // ===== תצוגה מקדימה והחלה על מלאי =====
    const stored = activeRules(await listRules(deps.store))
    const hidden = await hiddenIds(stored)
    let rules
    if (op === 'preview' && body.draft) {
      const v = validateRule(body.draft, { queues: deps.queues })
      if (!v.ok) return fail(400, 'invalid', { message: v.errors.join('; '), errors: v.errors })
      rules = [{ ...v.rule, enabled: true, dryRun: false, enabledAt: null }]
    } else if (op === 'preview' && body.ruleId) {
      const one = stored.find((r) => r.id === body.ruleId)
      if (!one || hidden.has(one.id)) return noRule()
      rules = [{ ...one, enabled: true, dryRun: false, enabledAt: null }]
    } else {
      rules = stored.filter((r) => r.enabled)
    }
    const items = await deps.loadItems()
    const ctx = { queues: deps.queues, mode: 'inventory', assignees: deps.resolveAssignees ? await deps.resolveAssignees(rules) : {} }
    const preview = previewRules(rules, items, ctx)
    if (op === 'preview') return { status: 200, body: { ok: true, preview: trimPreview(withoutRules(preview, hidden)), ruleIds: rules.map((r) => r.id).filter((id) => !hidden.has(id)), globalDryRun: isAutomationDryRun(env) } }

    // approve-inventory / apply-inventory: רק על כללים מופעלים ושמורים (לא טיוטה), ורק עם אישור מפורש
    if (body.confirmInventory !== true) return fail(400, 'confirm_required')
    if (preview.digest !== body.digest) return fail(409, 'digest_changed', { digest: preview.digest })
    // כלל מוסתר שחל על פריט בתוכנית חוסם (אין סמכות לנהל אותו), אבל בלי לנקוב בו או במאגרים שלו
    if (preview.perItem.some((i) => i.matched.some((id) => hidden.has(id)))) return fail(403, 'forbidden', { message: 'התוכנית כוללת כלל שאין לכם סמכות לנהל. פנו למנהל כללי.' })
    if (op === 'approve-inventory') {
      const out = await approveInventory(runDeps, { actor: await actorFor(rules), rules, preview })
      return { status: out.ok ? 200 : STATUS[out.outcome] ?? 409, body: { ...out, digest: preview.digest } }
    }
    const actor = await actorFor(rules)
    for (const r of rules.filter((x) => preview.perItem.some((i) => i.matched.includes(x.id)))) {
      const auth = canManageRule(actor, r)
      if (!auth.ok) return fail(403, 'forbidden', { message: auth.he })
    }
    const out = await applyRules(runDeps, { rules, items, ctx: { queues: deps.queues, assignees: ctx.assignees }, mode: 'inventory', actor: identity.login })
    const status = out.outcome === 'disabled' ? 404 : out.outcome === 'killed' ? STATUS.killed : out.outcome === 'needs-approval' ? STATUS.needs_approval : 200
    await writeAudit({ store: deps.store, logger: deps.logger, now: deps.now }, { kind: 'rules', actor: identity.login, actorKind: 'human-via-site', origin: 'human', outcome: `inventory-apply-${out.outcome}`, digest: preview.digest })
    return { status, body: { ok: status === 200 && out.outcome !== 'needs-approval', outcome: out.outcome, message: out.message || MESSAGES[out.outcome === 'needs-approval' ? 'needs_approval' : out.outcome] || out.outcome, digest: preview.digest, dryRun: out.outcome === 'dry-run', results: out.results || null } }
  } catch {
    // לא מדליפים פרטי שגיאה (ייתכן שמכילים כתובות / טוקנים) — רק הודעה כללית
    return fail(502, 'error', { message: 'הפעולה נכשלה. בדקו את המצב לפני ניסיון חדש.' })
  }
}

const PERMISSION_ORDER = ['read', 'triage', 'write', 'maintain', 'admin']

/**
 * מידע על מפתח יעד של כלל הקצאה, לבדיקת checkAssignee: ההרשאה הנמוכה ביותר שלו בין המאגרים שהכלל מגביל אליהם (null אם חסרה באחד).
 * כלל בלי הגבלת מאגר — אין עליו מידע, והתצוגה המקדימה תדלג עם "אין מידע" (לא ניחוש). זמינות ועומס לא ידועים כאן, ולכן לא מדווחים.
 * @param {object[]} rules
 * @param {{ permission: (repo: string, login: string) => Promise<string|null> }|null} github
 */
export async function resolveAssigneeInfo(rules, github) {
  const out = {}
  if (!github) return out
  for (const rule of rules) {
    const repos = rule.conditions?.repos || []
    if (!repos.length) continue
    for (const action of rule.actions || []) {
      if (action.type !== 'assign') continue
      const perms = await Promise.all(repos.map((repo) => github.permission(repo, action.login)))
      const weakest = perms.some((p) => !p) ? null : perms.reduce((a, b) => (PERMISSION_ORDER.indexOf(String(b).toLowerCase()) < PERMISSION_ORDER.indexOf(String(a).toLowerCase()) ? b : a))
      const prev = out[action.login]
      if (!prev || weakest === null || (prev.permission && PERMISSION_ORDER.indexOf(String(weakest).toLowerCase()) < PERMISSION_ORDER.indexOf(String(prev.permission).toLowerCase()))) out[action.login] = { permission: weakest }
    }
  }
  return out
}
