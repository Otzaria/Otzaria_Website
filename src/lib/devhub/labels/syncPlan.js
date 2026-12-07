/**
 * תוכנית סנכרון תוויות מול סטטוס (מפרט הבעלים §21) — טהורה, ללא כתיבה בעצמה.
 * כל סנכרון עושה: זיהוי מקור האירוע, מניעת לולאות, idempotency, מתג כיבוי, dry-run ויומן פעולות.
 *
 * מה התוכנית מחליטה: מהו הסטטוס האפקטיבי של issue (statusDerivation.js), האם יש לעדכן את שדה Status ב-Project
 * (statusOp — מבוצע על ידי סנכרון ה-Project הקיים, לא כאן), ואילו תוויות מראה להוסיף או להסיר (labelOps).
 * היא לעולם לא: יוצרת/מוחקת/משנה שם/צובעת תווית, סוגרת או פותחת issue, ונוגעת בתווית שאינה בקבוצת המראה.
 *
 * מתגים (כולם כבויים כברירת מחדל; אותו דפוס כמו OTZ_PROJECT_SYNC_*):
 *   OTZ_LABEL_SYNC_ENABLED=true            מתג כיבוי. בלעדיו כל אירוע נדלג ("kill-switch")
 *   OTZ_LABEL_SYNC_DRY_RUN=false           כתיבה אמיתית רק עם ערך זה במפורש. כל ערך אחר = dry-run
 *   OTZ_LABEL_SYNC_STATUS_LABELS={json}    מפת סטטוס -> תווית מראה. ריק = אין תוויות מראה (המצב היום)
 *   OTZ_LABEL_SYNC_OWN_LOGINS=a,b          זהויות הבוט שלנו (ברירת מחדל otzaria-bot[bot])
 *   OTZ_LABEL_SYNC_MAX_WRITES_PER_ITEM=6   מפסק מעגל: כתיבות לפריט בחלון של 10 דקות
 *   OTZ_LABEL_SYNC_MAX_TARGETS=50          תקרת פריטים לאצווה
 *   OTZ_LABEL_SYNC_DISABLE=issues.labeled  אירועים (name או name.action) שמושבתים
 *   OTZ_LABEL_SYNC_ON_DERIVED_EDIT=revert|ignore   מה לעשות כשאדם עורך ידנית תווית מראה (ברירת מחדל revert)
 */
import { isProtectedLabel } from './labelRules.js'
import { planMirror, resolveEffectiveStatus, validateStatusLabelMap } from './statusDerivation.js'

const AGENT_LOGINS = /^(copilot|copilot-swe-agent(\[bot\])?|chatgpt-codex-connector(\[bot\])?|codex(\[bot\])?|claude(\[bot\])?|anthropic-claude(\[bot\])?|cursor(\[bot\])?|cursor-agent(\[bot\])?|devin-ai-integration(\[bot\])?|google-labs-jules(\[bot\])?)$/i
const AUTOMATION_LOGINS = /\[bot\]$|^(otzaria-bot|OtzariaBot|github-actions|dependabot|renovate)$/i
const HEBREW = /[֐-׿]/
export const LOOP_DEFAULTS = Object.freeze({ maxWrites: 6, windowMs: 10 * 60 * 1000 })
const FORBIDDEN_OPS = Object.freeze({
  'rename-label': 'שינוי שם תווית', 'create-label': 'יצירת תווית', 'delete-label': 'מחיקת תווית', 'update-color': 'שינוי צבע תווית',
})

const intEnv = (v, d) => { const n = Number.parseInt(v, 10); return Number.isFinite(n) && n > 0 ? n : d }
const csv = (v) => String(v ?? '').split(',').map((s) => s.trim()).filter(Boolean)
const lower = (s) => String(s ?? '').toLowerCase()

/** @returns {object} הגדרות הסנכרון. writesEnabled=true רק כש-ENABLED=true וגם DRY_RUN=false מפורש, ובלי שגיאת הגדרה */
export function readSyncConfig(env = process.env) {
  let statusLabels = {}
  let configError = null
  const raw = (env.OTZ_LABEL_SYNC_STATUS_LABELS ?? '').trim()
  if (raw) {
    try {
      const parsed = JSON.parse(raw)
      validateStatusLabelMap(parsed)
      statusLabels = parsed
    } catch (e) {
      configError = e instanceof SyntaxError ? `שגיאת JSON במפת התוויות: ${e.message}` : e.message
    }
  }
  const enabled = env.OTZ_LABEL_SYNC_ENABLED === 'true'
  const dryRun = env.OTZ_LABEL_SYNC_DRY_RUN !== 'false'
  return {
    enabled, dryRun, writesEnabled: enabled && !dryRun && !configError, configError,
    statusLabels,
    ownLogins: csv(env.OTZ_LABEL_SYNC_OWN_LOGINS).length ? csv(env.OTZ_LABEL_SYNC_OWN_LOGINS) : ['otzaria-bot[bot]'],
    maxWritesPerItem: intEnv(env.OTZ_LABEL_SYNC_MAX_WRITES_PER_ITEM, LOOP_DEFAULTS.maxWrites),
    windowMs: LOOP_DEFAULTS.windowMs,
    maxTargets: intEnv(env.OTZ_LABEL_SYNC_MAX_TARGETS, 50),
    disabledEvents: csv(env.OTZ_LABEL_SYNC_DISABLE),
    onDerivedLabelEdit: env.OTZ_LABEL_SYNC_ON_DERIVED_EDIT === 'ignore' ? 'ignore' : 'revert',
  }
}

/** מי גרם לאירוע: human / automation / agent / unknown (ו-self מחושב ב-tagOrigin מול היומן) */
export function actorKindOf(login) {
  if (!login) return 'unknown'
  if (AGENT_LOGINS.test(login)) return 'agent'
  if (AUTOMATION_LOGINS.test(login)) return 'automation'
  return 'human'
}

/** מזהה יציב לאירוע; זהה באספקה חוזרת. הבחנה בין מופעים נעשית ב-`at` (כמו ב-sync-rules) */
export function eventKey(ev) {
  const sub = ev.subKey ?? ev.label ?? ev.workflowName ?? ev.reviewState
  return `${ev.name}.${ev.action}#${ev.number ?? ''}${sub ? `:${sub}` : ''}`
}

const within = (isoA, isoB, windowMs) => Number.isFinite(Date.parse(isoA)) && Number.isFinite(Date.parse(isoB)) && Date.parse(isoB) - Date.parse(isoA) >= 0 && Date.parse(isoB) - Date.parse(isoA) < windowMs

/**
 * תיוג מקור האירוע. self = אירוע של תווית שהסנכרון שלנו עצמו כתב (קיימת רשומת apply תואמת ביומן: אותו פריט, אותה תווית ופעולה,
 * בתוך חלון הזמן). אותה זהות בלי רשומה תואמת היא אוטומציה אחרת של אותו בוט, לא self — היא לא נדלגת אלא נבדקת מחדש (בטוח: אידמפוטנטי).
 */
export function tagOrigin(event, itemKey, log, config, now) {
  const sender = event.sender
  if (sender && config.ownLogins.map(lower).includes(lower(sender))) {
    const match = (log ?? []).find((e) => e.item === itemKey && e.decision === 'apply' && within(e.at, now, config.windowMs)
      && ((event.action === 'labeled' && e.add?.includes(event.label)) || (event.action === 'unlabeled' && e.remove?.includes(event.label))))
    return match ? { origin: 'self', matched: match } : { origin: 'automation', matched: null, ownIdentityUnmatched: true }
  }
  return { origin: actorKindOf(sender), matched: null }
}

const emptyOps = () => ({ add: [], remove: [], blocked: [] })

/**
 * @param {{ event:object, item:{key:string, kind:'issue'|'pr', labels:string[], repoLabels:string[], facts:object, projectStatus?:string|null, manual?:boolean, manualAt?:string|null}, config:object, actionLog?:object[], now:string }} p
 */
export function planItemSync({ event, item, config, actionLog = [], now }) {
  const key = item.key
  const base = { itemKey: key, event: eventKey(event), origin: 'unknown', dryRun: !config.writesEnabled, notes: [], labelOps: emptyOps(), statusOp: null, effective: null }
  const skip = (why, origin = base.origin) => finish({ ...base, origin, decision: 'skipped', skipped: why })
  const finish = (plan) => ({
    ...plan,
    log: {
      at: now, item: key, event: plan.event, eventAt: event.at ?? null, deliveryId: event.deliveryId ?? null, origin: plan.origin, decision: plan.decision,
      ...(plan.skipped && { reason: plan.skipped }), ...(plan.effective && { reason: plan.effective.reason }),
      from: item.projectStatus ?? null, to: plan.effective?.status ?? null,
      add: plan.labelOps.add, remove: plan.labelOps.remove, blocked: plan.labelOps.blocked, dryRun: plan.dryRun, notes: plan.notes,
    },
  })

  if (config.configError) return skip('bad-config')
  if (!config.enabled) return skip('kill-switch')
  if ((config.disabledEvents ?? []).some((d) => d === event.name || d === `${event.name}.${event.action}`)) return skip('rule-disabled')
  if (item.kind === 'pr') return skip('pr-not-mirrored')

  const tag = tagOrigin(event, key, actionLog, config, now)
  base.origin = tag.origin
  if (tag.origin === 'self') return skip('own-event', 'self')
  if (tag.ownIdentityUnmatched) base.notes.push('own-identity-unmatched')

  const counted = (e) => e.item === key && ['apply', 'would-apply', 'noop'].includes(e.decision)
  if (event.deliveryId && actionLog.some((e) => e.deliveryId === event.deliveryId && counted(e))) return skip('duplicate-delivery')
  if (actionLog.some((e) => counted(e) && e.eventKey === base.event && e.eventAt === (event.at ?? null) && event.at)) return skip('duplicate-event')

  const writes = actionLog.filter((e) => e.item === key && e.decision === 'apply' && within(e.at, now, config.windowMs)).length
  if (writes >= config.maxWritesPerItem) return skip('loop-guard')

  const group = Object.values(config.statusLabels ?? {})
  if (event.name === 'issues' && ['labeled', 'unlabeled'].includes(event.action) && group.includes(event.label)) {
    base.notes.push('derived-label-edited')
    if (config.onDerivedLabelEdit === 'ignore') return skip('derived-label-edit-ignored')
  }

  const eff = resolveEffectiveStatus({ facts: item.facts, projectStatus: item.projectStatus ?? null, manual: Boolean(item.manual), manualAt: item.manualAt ?? null })
  const statusOp = eff.changed ? { field: 'Status', from: item.projectStatus ?? null, to: eff.status, reason: eff.reason, via: 'project-sync' } : null
  const labelOps = planMirror({ itemLabels: item.labels ?? [], status: eff.status, map: config.statusLabels, repoLabels: item.repoLabels ?? [] })
  const ops = { add: labelOps.add, remove: labelOps.remove, blocked: labelOps.blocked }
  const check = validateLabelOps([...ops.add.map((label) => ({ type: 'add-label', item: key, label })), ...ops.remove.map((label) => ({ type: 'remove-label', item: key, label }))], { mirrorGroup: group })
  if (!check.ok) throw new Error(`תוכנית תוויות לא חוקית: ${check.errors.join('; ')}`)
  const quiet = !statusOp && !ops.add.length && !ops.remove.length && !ops.blocked.length
  return finish({ ...base, decision: quiet ? 'noop' : 'plan', effective: { status: eff.status, reason: eff.reason, basis: eff.basis, hard: eff.hard }, statusOp, labelOps: ops })
}

/** אצווה: מגבילה את מספר הפריטים שמתוכננים בפועל; השאר מדווחים (deferred), לא נעלמים */
export function planBatch(entries, { config, actionLog = [], now }) {
  const plans = []
  const deferredKeys = []
  let planned = 0
  for (const { event, item } of entries) {
    const r = planItemSync({ event, item, config, actionLog, now })
    if (r.decision === 'plan') {
      if (planned >= config.maxTargets) { deferredKeys.push(item.key); continue }
      planned++
    }
    plans.push(r)
  }
  return { plans, deferred: deferredKeys.length, deferredKeys }
}

/**
 * הרצה של תוכנית אחת מול io (מדומה בבדיקות; אין חיבור ל-GitHub בקוד הזה). כתיבה רק כש-writesEnabled.
 * io: { addLabel(key,label), removeLabel(key,label), log(entry), seen?(deliveryId), markSeen?(deliveryId), readLog?(key) }
 * שגיאת כתיבה: נרשמת ביומן (decision:'error'), לא מסומנת כנראית — כדי שהאירוע ינוסה שוב — והשגיאה נזרקת.
 */
export async function runLabelSync(event, item, io, config, { now = new Date().toISOString(), actionLog } = {}) {
  const log = actionLog ?? (await io.readLog?.(item.key)) ?? []
  if (event.deliveryId && io.seen && await io.seen(event.deliveryId)) {
    const entry = { at: now, item: item.key, event: eventKey(event), deliveryId: event.deliveryId, decision: 'skipped', reason: 'duplicate-delivery', add: [], remove: [], blocked: [], dryRun: !config.writesEnabled, notes: [] }
    await io.log(entry)
    return { decision: 'skipped', skipped: 'duplicate-delivery', log: entry }
  }
  const plan = planItemSync({ event, item, config, actionLog: log, now })
  if (plan.decision !== 'plan') {
    await io.log(plan.log)
    return plan
  }
  const decision = config.writesEnabled ? 'apply' : 'would-apply'
  const entry = { ...plan.log, decision, eventKey: plan.event }
  if (decision === 'apply') {
    try {
      for (const l of plan.labelOps.remove) await io.removeLabel(item.key, l)
      for (const l of plan.labelOps.add) await io.addLabel(item.key, l)
    } catch (e) {
      await io.log({ ...entry, decision: 'error', error: String(e?.message ?? e) })
      throw e
    }
  }
  await io.log(entry)
  if (decision === 'apply' && event.deliveryId && io.markSeen) await io.markSeen(event.deliveryId)
  return { ...plan, decision, log: entry }
}

/** שורות תצוגה (עברית) לתוכנית: אותן שורות ביומן ובמסך ה-dry-run */
export function describePlan(plan) {
  const mode = plan.dryRun ? 'הרצה יבשה' : 'כתיבה'
  if (plan.decision === 'skipped') return [`${plan.itemKey} | דולג (${plan.skipped}) | ${mode}`]
  if (plan.decision === 'noop') return [`${plan.itemKey} | ללא שינוי | ${mode}`]
  const status = plan.statusOp ? `סטטוס: ${plan.statusOp.from ?? 'ללא'} -> ${plan.statusOp.to} (${plan.statusOp.reason})` : `סטטוס: ללא שינוי (${plan.effective.status})`
  const l = [...plan.labelOps.add.map((x) => `+${x}`), ...plan.labelOps.remove.map((x) => `-${x}`)]
  const parts = [plan.itemKey, status, `תוויות: ${l.length ? l.join(' ') : 'ללא שינוי'}`]
  if (plan.labelOps.blocked.length) parts.push(`חסומות (לא נוצרות): ${plan.labelOps.blocked.map((b) => b.label).join(', ')}`)
  parts.push(mode)
  return [parts.join(' | ')]
}

/**
 * אימות פעולות תוויות לפני כל כתיבה. אסור: שינוי שם, יצירה, מחיקה, שינוי צבע. הוספה/הסרה על פריט — רק לתוויות קבוצת המראה
 * (ולא לתווית מוגנת). תיאור — רק לתווית קיימת, עד 100 תווים, ובלי לדרוס תיאור עברי קיים.
 * @returns {{ ok:boolean, errors:string[] }}
 */
export function validateLabelOps(ops, { mirrorGroup = [], existing = {} } = {}) {
  const errors = []
  for (const op of ops) {
    if (FORBIDDEN_OPS[op.type]) { errors.push(`אסור: ${FORBIDDEN_OPS[op.type]} (${op.label ?? '?'})`); continue }
    if (op.type === 'add-label' || op.type === 'remove-label') {
      if (mirrorGroup.includes(op.label)) continue
      errors.push(isProtectedLabel(op.label) ? `התווית ${op.label} מוגנת ואי אפשר להוסיף או להסיר אותה כאן` : `התווית ${op.label} אינה בקבוצת תוויות המראה`)
      continue
    }
    if (op.type === 'set-description') {
      const cur = existing[op.label]
      if (!cur) errors.push(`התווית ${op.label} לא קיימת (לא נוצרת)`)
      else if (HEBREW.test(cur.description ?? '')) errors.push(`התווית ${op.label} כבר עם תיאור בעברית: לא דורסים`)
      else if ([...String(op.to ?? '')].length > 100) errors.push(`התיאור של ${op.label} ארוך מ-100 תווים`)
      continue
    }
    errors.push(`פעולה לא מוכרת: ${op.type}`)
  }
  return { ok: errors.length === 0, errors }
}

