/**
 * התמדה, סמכות, אישור והחלה של כללי ההקצאה האוטומטית (rules.js). הכול דרך ה-store המשותף ודרך חבילת הפעולות של #330.
 *
 *  - כללים נשמרים ב-store (מרחב rules) עם גרסה: עריכה במקביל מזוהה (conflict), לא נדרסת בשקט.
 *  - יצירה / עריכה / הפעלה / מחיקה: רק מי שמורשה (canManageRule); כל שינוי ביומן.
 *  - החלה על מלאי קיים (פריטים שקדמו להפעלת הכלל) = דגל אישור נפרד, צמוד ל-digest של התצוגה המקדימה, חד-פעמי.
 *    מה שאושר הוא בדיוק מה שהוצג — שינוי כלשהו בתוכנית מבטל את האישור.
 *  - ביצוע רק כשכל השערים פתוחים: מתג RULES, אין כיבוי חירום, לא dry-run (גלובלי או ברמת הכלל), יש runAction. כל פעולה עוברת
 *    idempotency ב-store, נרשמת כמקור "אוטומציה" (מניעת לולאות), ומבוצעת עם expected — שינוי ידני בינתיים = 409 ולא דריסה.
 */
import { writeAudit } from './audit.js'
import { isAutomationDryRun, isAutomationFeatureEnabled } from './flags.js'
import { createIdempotentRunner } from './idempotent.js'
import { isKilled, recordOwnWrite } from './loopGuard.js'
import { canManageRule, digestOf, previewRules, validateRule } from './rules.js'

const RULE_MSG = {
  forbidden: 'אין לכם סמכות לנהל את הכלל הזה.',
  conflict: 'הכלל שונה בידי מישהו אחר מאז שנטען. רעננו ונסו שוב.',
  exists: 'כבר קיים כלל עם המזהה הזה.',
  not_found: 'הכלל לא נמצא.',
}
const res = (ok, outcome, extra = {}) => ({ ok, outcome, message: RULE_MSG[outcome] ?? outcome, ...extra })

export async function listRules(store) {
  return (await store.list('rules', { limit: 500 })).map((r) => ({ ...r.value, version: r.version })).sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : 1))
}

/**
 * יצירה (expectedVersion = null) או עדכון של כלל. כלל חדש נוצר כבוי ו-dry-run, אלא אם הועבר אחרת במפורש ומותר.
 * @param {{ store: any, logger?: any, now?: () => number, queues?: object }} deps
 * @param {{ actor: { login: string, siteAdmin: boolean, permissionByRepo?: object }, rule: object, expectedVersion?: number|null }} req
 */
export async function saveRule(deps, { actor, rule, expectedVersion = null }) {
  const v = validateRule(rule, { queues: deps.queues })
  if (!v.ok) return res(false, 'invalid', { errors: v.errors, message: v.errors.join('; ') })
  const auth = canManageRule(actor, v.rule)
  if (!auth.ok) return res(false, 'forbidden', { message: auth.he })
  const now = (deps.now || Date.now)()
  const audit = (entry) => writeAudit({ store: deps.store, logger: deps.logger, now: deps.now }, { kind: 'rules', actor: actor.login, actorKind: 'human-via-site', origin: 'human', ruleId: v.rule.id, ...entry })
  const existing = await deps.store.get('rules', v.rule.id)
  if (expectedVersion == null) {
    const created = { ...v.rule, enabled: false, dryRun: true, enabledAt: null, createdBy: actor.login, updatedBy: actor.login }
    const ins = await deps.store.insertIfAbsent('rules', v.rule.id, created)
    if (!ins.inserted) return res(false, 'exists')
    await audit({ outcome: 'created', ruleVersion: 1 })
    return res(true, 'created', { rule: { ...created, version: 1 } })
  }
  if (!existing) return res(false, 'not_found')
  // גם מי שמנהל את הכלל החדש חייב להיות מוסמך לכלל הקיים (אי אפשר "לחטוף" כלל של מאגר אחר בשינוי התנאים)
  const authOld = canManageRule(actor, existing.value)
  if (!authOld.ok) return res(false, 'forbidden', { message: authOld.he })
  const enabling = v.rule.enabled && !existing.value.enabled
  const value = {
    ...v.rule, createdBy: existing.value.createdBy, updatedBy: actor.login,
    // Never accept this identity from the rule JSON. It is the verified GitHub
    // account of the person who last approved this rule version.
    authorizedGithubId: Number.isSafeInteger(actor.githubId) && actor.githubId > 0 ? actor.githubId : null,
    enabledAt: v.rule.enabled ? (enabling ? new Date(now).toISOString() : existing.value.enabledAt ?? new Date(now).toISOString()) : null,
  }
  const rep = await deps.store.replaceIfVersion('rules', v.rule.id, expectedVersion, value)
  if (!rep.ok) return res(false, 'conflict', { current: rep.record ? { ...rep.record.value, version: rep.record.version } : null })
  await audit({ outcome: enabling ? 'enabled' : v.rule.enabled ? 'updated' : 'saved-disabled', ruleVersion: rep.record.version })
  return res(true, 'updated', { rule: { ...value, version: rep.record.version } })
}

export async function deleteRule(deps, { actor, id, expectedVersion }) {
  const rec = await deps.store.get('rules', id)
  if (!rec) return res(false, 'not_found')
  const auth = canManageRule(actor, rec.value)
  if (!auth.ok) return res(false, 'forbidden', { message: auth.he })
  if (rec.version !== expectedVersion) return res(false, 'conflict')
  // כיבוי לפני מחיקה בשתי כתיבות מותנות — מחיקה ישירה לא קיימת ב-store בכוונה, כדי שיישאר עקבות: הכלל נשמר כבוי
  const rep = await deps.store.replaceIfVersion('rules', id, expectedVersion, { ...rec.value, enabled: false, enabledAt: null, deleted: true, updatedBy: actor.login })
  if (!rep.ok) return res(false, 'conflict')
  await writeAudit({ store: deps.store, logger: deps.logger, now: deps.now }, { kind: 'rules', actor: actor.login, actorKind: 'human-via-site', origin: 'human', ruleId: id, outcome: 'deleted' })
  return res(true, 'deleted')
}

/** כללים פעילים בלבד (לא נמחקו) */
export const activeRules = (rules) => rules.filter((r) => !r.deleted)

/**
 * אישור החלה על מלאי קיים. נוצר רק אחרי תצוגה מקדימה, בידי מוסמך לכל הכללים המעורבים, וצמוד ל-digest.
 */
export async function approveInventory(deps, { actor, rules, preview }) {
  const involved = rules.filter((r) => preview.perItem.some((i) => i.matched.includes(r.id)))
  for (const r of involved) {
    const auth = canManageRule(actor, r)
    if (!auth.ok) return res(false, 'forbidden', { message: auth.he, ruleId: r.id })
  }
  if (!preview.ops.length) return res(false, 'nothing_to_approve', { message: 'אין מה לאשר: התוכנית ריקה.' })
  const rec = { digest: preview.digest, approvedBy: actor.login, at: new Date((deps.now || Date.now)()).toISOString(), used: false, ops: preview.ops.length }
  const ins = await deps.store.insertIfAbsent('approvals', preview.digest, rec, { ttlMs: 60 * 60_000 })
  await writeAudit({ store: deps.store, logger: deps.logger, now: deps.now }, { kind: 'rules', actor: actor.login, actorKind: 'human-via-site', origin: 'human', outcome: 'inventory-approved', digest: preview.digest, detail: { ops: preview.ops.length } })
  return res(true, 'approved', { digest: preview.digest, alreadyApproved: !ins.inserted })
}

/**
 * החלת כללים על פריטים.
 * @param {*} deps  { store, env, runAction?, logger?, now?, queues? }
 * @param {{ rules: object[], items: object[], ctx?: object, mode?: 'incoming'|'inventory', actor?: string }} req
 */
export async function applyRules(deps, { rules, items, ctx = {}, mode = 'incoming', actor = 'automation' }) {
  const env = deps.env ?? process.env
  const audit = (entry) => writeAudit({ store: deps.store, logger: deps.logger, now: deps.now }, { kind: 'rules-apply', actor, actorKind: 'automation', origin: 'automation', ...entry })
  if (!isAutomationFeatureEnabled('RULES', env)) return { outcome: 'disabled', preview: null }
  const kill = await isKilled({ env, store: deps.store })
  if (kill.killed) { await audit({ outcome: 'killed', reason: kill.reason }); return { outcome: 'killed', reason: kill.reason, preview: null } }

  const preview = previewRules(rules, items, { ...ctx, mode, queues: ctx.queues ?? deps.queues })
  const dryRun = isAutomationDryRun(env) || !deps.runAction
  if (dryRun) {
    await audit({ outcome: 'dry-run', dryRun: true, digest: preview.digest, planned: preview.totals })
    return { outcome: 'dry-run', preview }
  }
  if (mode === 'inventory') {
    const approval = await deps.store.get('approvals', preview.digest)
    if (!approval || approval.value.used) {
      await audit({ outcome: 'needs-approval', digest: preview.digest })
      return { outcome: 'needs-approval', preview, message: 'החלה על מלאי קיים דורשת אישור נפרד של התצוגה המקדימה המדויקת הזו.' }
    }
    // חד-פעמי: מסמנים כמנוצל לפני הביצוע, כך שגם ניסיון חוזר מקביל לא יחיל פעמיים
    const used = await deps.store.replaceIfVersion('approvals', preview.digest, approval.version, { ...approval.value, used: true }, { ttlMs: 60 * 60_000 })
    if (!used.ok) return { outcome: 'needs-approval', preview, message: 'האישור כבר נוצל.' }
  }
  const runner = createIdempotentRunner({ store: deps.store, ns: 'rules-idem' })
  const results = []
  for (const r of preview.perItem) {
    for (const op of r.ops.filter((o) => !o.simulated)) {
      const currentKill = await isKilled({ env, store: deps.store })
      if (currentKill.killed) {
        await audit({ outcome: 'killed', reason: currentKill.reason })
        return { outcome: 'killed', reason: currentKill.reason, preview, results }
      }
      const key = `rule:${r.nodeId}:${op.action}:${digestOf([op.add, op.assignee, op.value, op.expected])}`
      const out = await runner.run(key, op, async () => {
        const field = op.action === 'set-labels' ? 'labels' : op.action
        await recordOwnWrite(deps.store, { nodeId: r.nodeId, field: `rule-${field}`, value: op.add ?? op.assignee ?? op.value, now: deps.now })
        const { ruleIds, simulated, ...body } = op
        const response = await deps.runAction({ ...body, idempotencyKey: `rule_${digestOf([r.nodeId, body])}` }, ruleIds)
        return { status: response.status, ok: response.status === 200 && response.body?.ok === true, error: response.body?.error, result: response.body?.result, uncertain: Boolean(response.body?.uncertain) }
      })
      results.push({ itemKey: r.itemKey, action: op.action, state: out.state, ok: out.result?.ok ?? false })
      await audit({ itemKey: r.itemKey, nodeId: r.nodeId, ruleId: op.ruleIds?.[0], outcome: out.state === 'executed' ? (out.result?.ok ? 'applied' : out.result?.status === 409 ? 'skipped-conflict' : 'failed') : out.state, detail: { action: op.action }, digest: preview.digest, dryRun: false })
    }
  }
  const failed = results.some((x) => x.state === 'unknown' || (x.state === 'executed' && !x.ok))
  return { outcome: failed ? 'partial' : 'applied', preview, results }
}
