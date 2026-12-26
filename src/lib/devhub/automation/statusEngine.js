/**
 * הרצת מנוע ההתקדמות: חישוב טהור (issueStatus.js) + שערי בטיחות + ביצוע דרך חבילת הפעולות של #330, בלי לולאות.
 *
 * סדר השערים, כולם לפני כל כתיבה:
 *  1. מתגים (DEVELOPER_HUB_AUTOMATION_ENABLED + STATUS) — כבוי: לא קורה כלום.
 *  2. מתג כיבוי (env או store; לא ניתן לקרוא — נחשב כבוי).
 *  3. החלטה ידנית של מתחזק — מוגנת (המנוע מציג מה הנתונים מצביעים עליו, ולא משנה).
 *  4. dry-run (ברירת מחדל, או אין writer): מחזיר את התוכנית ורושם ביומן, בלי לשנות דבר ובלי לצרוך מפתח idempotency.
 *  5. idempotency לכל מעבר, ב-store המשותף: מפתח = nodeId + שדה + מ→אל + digest של העובדות. אותו מעבר על אותן
 *     עובדות לא נכתב פעמיים (גם בין תהליכים / אחרי הפעלה מחדש); עובדות אחרות — מפתח אחר.
 *  6. תיוג מקור: הכתיבה נרשמת כ"מהאוטומציה" לפני שהיא יוצאת, כדי שהד האירוע יזוהה ולא יעורר חישוב חדש.
 *
 * מעבר סגירה (Done / Not planned / Duplicate) לעולם אינו נכתב כאן: issueStatus לא פולט אותו, וגם כאן נבדק (הגנה כפולה).
 * הצעות סגירה (proposals) מוחזרות ליומן ולממשק בלבד.
 */
import { writeAudit } from './audit.js'
import { isAutomationDryRun, isAutomationFeatureEnabled } from './flags.js'
import { createIdempotentRunner, sha256, stableStringify } from './idempotent.js'
import { classifyEvent, isKilled, recordOwnWrite } from './loopGuard.js'
import { computeIssueStatus } from './issueStatus.js'
import { nativeKeyFromId, isClosingNative } from './statusLabels.js'

/** מעבר → גוף פעולה של #330 (רק שדה Status של לוח העבודה; סטטוס מובנה דורש writer ייעודי כשהיכולת קיימת) */
export function transitionToAction(transition, { repo, number }) {
  if (transition.field !== 'project') return null
  return { action: 'set-status', repo, number, value: transition.to, expected: transition.from ?? null }
}

/**
 * writer שמבצע מעברי Status של לוח העבודה דרך runAction (= handleDevhubAction של #330, עם כל השערים שלו).
 * @param {(body: object) => Promise<{status:number, body:object}>} runAction
 */
export function createActionsStatusWriter(runAction) {
  return {
    async applyTransition(transition, facts) {
      const [repo, num] = String(facts.key).split('#')
      const body = transitionToAction(transition, { repo, number: Number(num) })
      if (!body) return { ok: false, error: 'native_unsupported', message: 'כתיבת סטטוס מובנה אינה נתמכת כאן' }
      const idem = `engine_${sha256(stableStringify({ transition, facts }))}`
      const res = await runAction({ ...body, idempotencyKey: idem.length >= 8 ? idem : `${idem}_____` })
      return { ok: res.status === 200 && res.body?.ok === true, status: res.status, result: res.body?.result, error: res.body?.error, message: res.body?.message, uncertain: Boolean(res.body?.uncertain) }
    },
  }
}

/**
 * @param {{ facts: object, store: any, env?: object, writer?: { applyTransition: Function }|null, policy?: object, logger?: any, now?: () => number, actor?: string }} deps
 */
export async function runStatusEngine({ facts, store, env = process.env, writer = null, policy = {}, logger = console, now = Date.now, actor = 'automation' }) {
  const audit = (entry) => writeAudit({ store, logger, now }, { kind: 'status-engine', actor, actorKind: 'automation', origin: 'automation', itemKey: facts.key, nodeId: facts.nodeId, ...entry })
  if (!isAutomationFeatureEnabled('STATUS', env)) return { outcome: 'disabled', transitions: [], proposals: [] }
  const kill = await isKilled({ env, store })
  if (kill.killed) { await audit({ outcome: 'killed', reason: kill.reason }); return { outcome: 'killed', reason: kill.reason, transitions: [], proposals: [] } }

  const computed = computeIssueStatus(facts, policy)
  const base = { computed, transitions: computed.transitions, proposals: computed.proposals }
  for (const p of computed.proposals) await audit({ outcome: 'proposal', reason: p.reasonCode, detail: { target: p.target }, digest: computed.digest })
  if (computed.protected) { await audit({ outcome: 'protected', reason: 'manual-decision', digest: computed.digest }); return { outcome: 'protected', ...base, transitions: [] } }
  if (!computed.transitions.length) return { outcome: 'noop', ...base }
  if (computed.transitions.some((t) => t.closing || (t.field === 'native' && isClosingNative(nativeKeyFromId(t.to))))) {
    await audit({ outcome: 'refused-closing', reason: 'closing-transition' })
    return { outcome: 'refused-closing', ...base, transitions: [] }
  }

  const dryRun = isAutomationDryRun(env) || !writer
  if (dryRun) {
    await audit({ outcome: 'dry-run', dryRun: true, planned: computed.transitions, digest: computed.digest })
    return { outcome: 'dry-run', ...base }
  }

  const runner = createIdempotentRunner({ store, ns: 'engine-idem' })
  const results = []
  for (const t of computed.transitions) {
    const currentKill = await isKilled({ env, store })
    if (currentKill.killed) {
      await audit({ outcome: 'killed', reason: currentKill.reason })
      return { ...base, outcome: 'killed', reason: currentKill.reason, results }
    }
    const key = `transition:${facts.nodeId || facts.key}:${t.field}:${t.from ?? ''}->${t.to}:${computed.digest}`
    const r = await runner.run(key, { nodeId: facts.nodeId, t }, async () => {
      await recordOwnWrite(store, { nodeId: facts.nodeId || facts.key, field: t.field === 'native' ? 'nativeStatus' : 'projectStatus', value: t.to, transitionKey: key, now })
      const res = await writer.applyTransition(t, facts)
      if (res?.uncertain) return { ...res, uncertain: true }
      return res
    })
    results.push({ field: t.field, to: t.to, state: r.state, result: r.result ?? null })
    await audit({ outcome: r.state === 'executed' ? (r.result?.ok ? 'applied' : 'failed') : r.state, from: t.from, to: t.to, digest: computed.digest, dryRun: false })
  }
  const applied = results.some((r) => r.state === 'executed' && r.result?.ok)
  const failed = results.find((r) => r.state === 'unknown' || (r.state === 'executed' && !r.result?.ok))
  return { outcome: failed ? 'error' : applied ? 'applied' : 'duplicate', ...base, results }
}

/**
 * אירוע שינוי שדה (webhook / סנכרון): האם צריך לחשב מחדש? הד של האוטומציה — לא. (נעילת החלטה ידנית: loopGuard.handleFieldEvent.)
 * @returns {Promise<{ recompute: boolean, origin: 'automation'|'external', reason: string }>}
 */
export async function shouldRecomputeOnEvent(store, event, opts = {}) {
  const c = await classifyEvent(store, event, opts)
  return { recompute: c.origin === 'external', origin: c.origin, reason: c.reason }
}
