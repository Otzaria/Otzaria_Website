/**
 * מריץ את תור הכתיבות מול ה-writer, בקצב מוגבל ועם התאוששות מכשל חלקי. לא נשען על זיכרון תהליך: כל הצעדים שבוצעו נשמרים
 * ב-op (stepsDone), והמכסה והמפסק נשמרים באחסון.
 *
 * op = add_item | set_fields. צעדים: `add` (addProjectV2ItemById; אידמפוטנטי: על פריט שכבר בלוח מחזיר אותו), ואז `field:<key>`
 * לכל שדה. קריסה באמצע: הלידה (lease) פוקעת, ה-op נתפס שוב, וממשיך מהצעד הראשון שלא בוצע. כתיבה של ערך זהה בטוחה.
 *
 * פריט שכבר היה בלוח לפני הקליטה (הוספה ידנית, זריעה קודמת): ערכי Status / תחום / ממתין שיש לו נשמרים ואינם נדרסים בערך
 * ההתחלתי. הם נקראים באותה מוטציה של ההוספה, ולכן ההגנה חלה על כל המסלולים (webhook, sweep, reconcile) בלי בקשה נוספת.
 *
 * ניתוב ללא ערבוב: projectId/fieldId/optionId נפתרים מה-registry של `op.project` בלבד, ו-assertOwnedBy מוודא שהמזהה שייך
 * ללוח הזה. סוג תוכן ↔ סוג מזהה נבדק (issue מול PR). registry עם problems = סירוב לכתוב.
 */
import { assertIdKind, projectByKey } from '../projects/projectConfig.js'
import { audit } from './audit.js'
import { mutateItem } from './itemState.js'
import { backoffMs, breakerFailure, breakerStatus, breakerSuccess, classifyError } from './rateLimit.js'

const MAX_INLINE_WAIT_MS = 5000
/** שדות שאדם קובע: לא נדרסים בהוספה. הסטטוס של PR נגזר מ-GitHub (טיוטה / בסקירה / מוזג) ולכן אינו כאן. */
const KEEP_EXISTING = Object.freeze({ issue: ['status', 'area', 'waiting'], pr: ['area'] })

export const stepsFor = (op) => [...(op.type === 'add_item' ? ['add'] : []), ...Object.keys(op.fields).map((k) => `field:${k}`)]

function contentIdOf(op) {
  const { nodeId, kind } = op.content
  return assertIdKind(kind === 'pr' ? 'pullRequest' : 'issue', nodeId, `${op.project}.content`)
}

/** פותר את ערך השדה ל-value של GraphQL, מה-registry של הלוח; זורק field_missing / option_missing (=skip). */
function resolveValue({ op, key, registry, projectsCfg }) {
  const def = projectByKey(projectsCfg, op.project).fields[key]
  const spec = op.fields[key]
  const fieldId = registry.fieldId(op.project, key)
  registry.assertOwnedBy(op.project, 'field', fieldId)
  if (def?.type === 'text') return { fieldId, value: { text: String(spec.text) } }
  if (def?.type === 'date') return { fieldId, value: { date: String(spec.date) } }
  const optionId = registry.optionId(op.project, key, spec.optionName)
  registry.assertOwnedBy(op.project, 'option', optionId)
  return { fieldId, value: { singleSelectOptionId: optionId } }
}

/**
 * @param {object} d
 * @param {object} d.store @param {object} d.cfg @param {object} d.projectsCfg
 * @param {object} d.writer ממשק writer (githubWriter.js)
 * @param {() => Promise<object>} d.getRegistry מחזיר registry (buildRegistry) טרי
 * @param {() => number} d.clock @param {(ms:number)=>Promise<void>} d.sleep @param {() => number} [d.rand]
 * @param {number} [d.maxOps]
 * @param {number} [d.deadlineAt] זמן clock() מוחלט; אחרי שחלף לא נתבעת פעולה חדשה (stoppedBy='deadline'), והשאר נשאר לטיק הבא
 */
export async function drain({ store, cfg, projectsCfg, writer, getRegistry, clock = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), rand = Math.random, maxOps = Infinity, deadlineAt = Infinity, checkIssueProgress = null }) {
  const rep = { executedSteps: 0, opsDone: 0, skippedSteps: 0, deadLettered: 0, retried: 0, deferred: 0, stoppedBy: null, nextEligibleAt: null }
  if (!cfg.writesAllowed) return { ...rep, dryRun: true, stoppedBy: 'dry_run' }
  if (cfg.killAll || (await store.getState('kill'))?.on) return { ...rep, stoppedBy: 'kill_switch' }
  const registry = await getRegistry()
  if (registry.problems.length) return { ...rep, stoppedBy: 'registry_problems', problems: registry.problems }

  while (rep.opsDone + rep.deadLettered < maxOps) {
    if (clock() >= deadlineAt) { rep.stoppedBy = 'deadline'; break }
    if ((await store.getState('kill'))?.on) { rep.stoppedBy = 'kill_switch'; break }
    const br = await breakerStatus(store, clock())
    if (br.open) { rep.stoppedBy = 'breaker_open'; rep.nextEligibleAt = br.openUntil; break }
    const op = await store.claimOp(clock(), cfg.queue.opLeaseMs)
    if (!op) break
    const outcome = await runOp({ op, store, cfg, projectsCfg, writer, registry, clock, sleep, rand, rep, checkIssueProgress })
    if (outcome === 'stop') break
  }
  rep.deferred = await store.countOps('pending')
  return rep
}

async function runOp({ op, store, cfg, projectsCfg, writer, registry, clock, sleep, rand, rep, checkIssueProgress }) {
  const done = new Set(op.stepsDone ?? [])
  const fail = async (e, step) => {
    const c = classifyError(e)
    const now = clock()
    const failures = (op.failures ?? 0) + 1
    if (c.kind === 'permanent' || failures >= cfg.queue.maxAttempts) {
      await store.deadLetterOp(op.opKey, `${step}: ${e.code ?? e.name}: ${e.message}`, now)
      await audit(store, now, { event: 'write', decision: 'dead_letter', op: op.opKey, step, project: op.project, item: op.content.key, error: `${e.code ?? e.name}` })
      rep.deadLettered += 1
      return 'continue'
    }
    const rate = c.kind === 'rate_limit'
    const br = await breakerFailure(store, cfg, now, { rateLimited: rate, retryAfterMs: c.retryAfterMs ?? 0 })
    const retryAt = rate ? now + Math.max(c.retryAfterMs ?? 0, cfg.breaker.pauseMs) : now + backoffMs(failures, rand)
    await store.nackOp(op.opKey, { now, retryAt, error: `${step}: ${e.message}`, failures })
    await audit(store, now, { event: 'write', decision: rate ? 'rate_limited' : 'retry', op: op.opKey, step, project: op.project, item: op.content.key, retryAt })
    rep.retried += 1
    if (br.tripped) { rep.stoppedBy = 'breaker_open'; rep.nextEligibleAt = br.openUntil; return 'stop' }
    return 'continue'
  }

  let itemId = (await store.getItem(op.project, op.content.nodeId))?.projectItemId ?? null
  for (const step of stepsFor(op)) {
    if (done.has(step)) continue
    const current = await store.getItem(op.project, op.content.nodeId)
    if (current && (['removed_by_human', 'deleted'].includes(current.phase) || current.transferredTo)) {
      await store.ackOp(op.opKey, clock())
      rep.opsDone += 1
      return 'continue'
    }
    const isIssueStatus = step === 'field:status' && op.content.kind === 'issue'
    const isProgress = isIssueStatus && Object.hasOwn(op.fields.status, 'progressExpected')
    if (isIssueStatus && current?.statusBy === 'human') {
      await store.markOpStep(op.opKey, step)
      rep.skippedSteps += 1
      continue
    }
    const stop = async () => {
      await store.releaseOp(op.opKey, { retryAt: clock() })
      rep.stoppedBy = 'kill_switch'
      return 'stop'
    }
    const reserve = async () => {
      for (;;) {
        if ((await store.getState('kill'))?.on) { await stop(); return false }
        const b = await store.reserveWrite(cfg, clock(), op.content.nodeId)
        if (b.ok) return true
        if (b.waitMs <= MAX_INLINE_WAIT_MS) { await sleep(b.waitMs); continue }
        await store.releaseOp(op.opKey, { retryAt: clock() + b.waitMs })
        rep.stoppedBy = b.reason; rep.nextEligibleAt = clock() + b.waitMs
        return false
      }
    }
    if (!(await reserve())) return 'stop'
    if ((await store.getState('kill'))?.on) return stop()
    try {
      const projectId = registry.assertOwnedBy(op.project, 'project', registry.projectId(op.project))
      if (isProgress) {
        // Read the board after any budget wait. A temporary pause keeps the
        // intent queued; absent or changed evidence cancels it.
        const fresh = checkIssueProgress ? await checkIssueProgress(op) : null
        if (fresh === undefined) {
          await store.releaseOp(op.opKey, { retryAt: clock() + 5 * 60_000 })
          return 'continue'
        }
        if ((await store.getState('kill'))?.on) return stop()
        const latest = await store.getItem(op.project, op.content.nodeId)
        const superseded = Object.hasOwn(latest?.fields?.status ?? {}, 'progressExpected') &&
          !sameProgress(latest.fields.status, op.fields.status)
        const protectedItem = !latest || latest.statusBy === 'human' || latest.phase !== 'added' || latest.transferredTo
        const { progressExpected: expected, optionName: desired } = op.fields.status
        if (protectedItem || superseded || !fresh?.onBoard || !fresh.itemId || fresh.current !== expected || fresh.desired !== desired) {
          if (!protectedItem && !superseded) {
            const actual = fresh?.onBoard ? fresh.current : expected
            const manuallyChanged = Boolean(fresh && (!fresh.onBoard || (actual !== expected && actual !== desired)))
            await settleProgress(store, op, actual, manuallyChanged)
          }
          await store.markOpStep(op.opKey, step)
          rep.skippedSteps += 1
          continue
        }
        itemId = assertIdKind('item', fresh.itemId, 'itemId')
      }
      if (step === 'add') {
        const fields = projectByKey(projectsCfg, op.project).fields
        const keep = KEEP_EXISTING[op.content.kind]
        const r = await writer.addItem({ projectId, contentId: contentIdOf(op), readFields: keep.map((key) => ({ key, name: fields[key].name })) })
        const existing = Object.fromEntries(Object.entries(r.existing ?? {}).filter(([key]) => keep.includes(key)))
        itemId = assertIdKind('item', r.itemId, 'itemId')
        await persistItemId(store, op, itemId, existing)
        for (const key of Object.keys(existing)) if (op.fields[key]) { done.add(`field:${key}`); await store.markOpStep(op.opKey, `field:${key}`) }
      } else {
        if (!itemId) { // הפריט נוסף שלא דרכנו: addProjectV2ItemById מחזיר את הקיים
          const r = await writer.addItem({ projectId, contentId: contentIdOf(op) })
          itemId = assertIdKind('item', r.itemId, 'itemId')
          await persistItemId(store, op, itemId)
          await store.recordWrite({ at: clock(), projectKey: op.project, itemNodeId: op.content.nodeId })
          if (!(await reserve())) return 'stop'
        }
        const key = step.slice('field:'.length)
        let resolved
        try { resolved = resolveValue({ op, key, registry, projectsCfg }) } catch (e) {
          if (classifyError(e).kind !== 'skip') throw e
          rep.skippedSteps += 1
          await store.markOpStep(op.opKey, step)
          await audit(store, clock(), { event: 'write', decision: 'skipped_step', op: op.opKey, step, project: op.project, item: op.content.key, reason: e.code })
          continue
        }
        await writer.setFieldValue({ projectId, itemId, ...resolved })
        if (isProgress) await settleProgress(store, op, op.fields.status.optionName)
      }
      await store.recordWrite({ at: clock(), projectKey: op.project, itemNodeId: op.content.nodeId })
      await store.markOpStep(op.opKey, step)
      await breakerSuccess(store)
      rep.executedSteps += 1
      await audit(store, clock(), { event: 'write', decision: 'executed', op: op.opKey, step, project: op.project, item: op.content.key })
    } catch (e) {
      return fail(e, step)
    }
  }
  await store.ackOp(op.opKey, clock())
  await mutateItem(store, op.project, op.content.nodeId, (rec) => (rec && rec.phase !== 'removed_by_human' && rec.phase !== 'deleted' ? { ...rec, phase: 'added', projectItemId: itemId ?? rec.projectItemId } : null))
  rep.opsDone += 1
  return 'continue'
}

const sameProgress = (status, expected) => status?.optionName === expected.optionName &&
  status?.progressExpected === expected.progressExpected

function settleProgress(store, op, status, manuallyChanged = false) {
  return mutateItem(store, op.project, op.content.nodeId, (rec) => {
    if (!rec || rec.statusBy === 'human' || !sameProgress(rec.fields?.status, op.fields.status)) return rec
    const fields = { ...rec.fields }
    if (status) fields.status = { optionName: status }
    else delete fields.status
    return { ...rec, fields, statusBy: manuallyChanged ? 'human' : rec.statusBy }
  })
}

async function persistItemId(store, op, itemId, existing = {}) {
  const kept = Object.fromEntries(Object.entries(existing).map(([key, optionName]) => [key, { optionName }]))
  await mutateItem(store, op.project, op.content.nodeId, (rec) => (rec ? { ...rec, projectItemId: itemId, fields: { ...(rec.fields ?? {}), ...kept }, ...(kept.status ? { statusBy: 'human' } : {}) } : null))
}
