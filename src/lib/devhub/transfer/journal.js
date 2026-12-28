import { randomUUID } from 'node:crypto'
/**
 * יומן ריצה לפעולות רב-צעדיות מול GitHub (שכפול, פיצול) — נשען על האחסון המשותף (automation/store.js), לא על זיכרון תהליך.
 *
 * המטרה: כישלון חלקי הוא מצב שאפשר להתאושש ממנו, בלי יתומים ובלי יצירה כפולה:
 *  - לפני כל צעד נרשם "inflight" (נשמר במסד לפני שהכתיבה יוצאת), ואחרי — "done" עם התוצאה (מזהה שנוצר וכו').
 *  - צעד שהסתיים בכישלון לא-ודאי (רשת, 5xx, תהליך שקרס) הוא "unknown": לפני שמנסים שוב, מריצים recover() שמחפש ב-GitHub
 *    (לפי סימן מזהה שהוטמע בגוף) אם הכתיבה בוצעה. בלי recover — לא מבצעים שוב (נדרשת בדיקה ידנית), אלא אם הצעד safeToRetry.
 *  - כישלון ודאי (4xx) הוא "failed": אפשר לנסות שוב אחרי תיקון הקלט. צעד שתלוי בצעד שנכשל נשאר "pending" ולא מתבצע.
 *  - lease: ריצה אחת בכל רגע; תהליך שקרס משחרר את הריצה אחרי leaseMs.
 *  - אותו runKey עם planHash אחר = conflict.
 *
 * ערכים בלבד נשמרים (מזהים ומספרים) — לא תוכן של issue.
 */
const NS = 'transfer-run'
const LEASE_MS = 5 * 60_000
const CAS_RETRIES = 4

const iso = (ms) => new Date(ms).toISOString()
const isDefinitive = (err) => err?.definitive === true || (Number.isInteger(err?.status) && err.status >= 400 && err.status < 500 && err.status !== 408)
const brief = (err) => String(err?.message || err || '').replace(/\s+/g, ' ').slice(0, 160)

async function mutate(store, runKey, fn) {
  for (let i = 0; i < CAS_RETRIES; i += 1) {
    const rec = await store.get(NS, runKey)
    if (!rec) return null
    const next = fn(structuredClone(rec.value))
    if (!next) return null
    const saved = await store.replaceIfVersion(NS, runKey, rec.version, next)
    if (saved.ok) return saved.record
  }
  return null
}

export async function loadRun({ store, runKey }) {
  return (await store.get(NS, runKey))?.value ?? null
}

/**
 * @param {{
 *  store: any, runKey: string, kind: string, planHash: string, owner?: string, now?: () => number, leaseMs?: number,
 *  shouldAbort?: () => boolean | Promise<boolean>,   // נבדק לפני כל צעד; true = עוצרים (state: partial, aborted: true)
 *  steps: { id: string, dependsOn?: string[], safeToRetry?: boolean,
 *           perform: (ctx: { results: Record<string, any> }) => Promise<any>,
 *           recover?: (ctx: { results: Record<string, any> }) => Promise<{ found: boolean, result?: any }> }[],
 * }} opts
 * @returns {Promise<{ state: 'done'|'partial'|'replayed'|'in_progress'|'conflict'|'abandoned', run?: object, results?: Record<string, any>, needsManual?: string[] }>}
 */
export async function runSteps({ store, runKey, kind, planHash, steps, owner = 'proc', now = Date.now, leaseMs = LEASE_MS, shouldAbort }) {
  const fresh = { kind, planHash, status: 'running', lease: null, steps: {} }
  const ins = await store.insertIfAbsent(NS, runKey, fresh)
  let rec = ins.record
  if (!ins.inserted) {
    const v = rec.value
    if (v.kind !== kind || v.planHash !== planHash) return { state: 'conflict' }
    if (v.status === 'abandoned') return { state: 'abandoned', run: v }
    if (v.status === 'done') return { state: 'replayed', run: v, results: Object.fromEntries(Object.entries(v.steps).map(([k, s]) => [k, s.result])) }
    if (v.lease && Date.parse(v.lease.until) > now()) return { state: 'in_progress', run: v }
  }
  const pending = Object.fromEntries(steps.filter((s) => !rec.value.steps[s.id]).map((s) => [s.id, { status: 'pending' }]))
  const leaseToken = randomUUID()
  const claimed = await store.replaceIfVersion(NS, runKey, rec.version, { ...rec.value, status: 'running', lease: { owner, token: leaseToken, until: iso(now() + leaseMs) }, steps: { ...pending, ...rec.value.steps } })
  if (!claimed.ok) return { state: 'in_progress' }
  rec = claimed.record

  const results = {}
  for (const [id, s] of Object.entries(rec.value.steps)) if (s.status === 'done') results[id] = s.result
  const ctx = { results }
  const setStep = (id, patch) => mutate(store, runKey, (v) => {
    if (v.status !== 'running' || v.lease?.token !== leaseToken) return null
    v.lease.until = iso(now() + leaseMs)
    v.steps[id] = { ...(v.steps[id] || {}), ...patch }
    return v
  })

  let aborted = false
  for (const step of steps) {
    const current = await loadRun({ store, runKey })
    if (current?.status === 'abandoned') return { state: 'abandoned', run: current, results }
    if (current?.lease?.token !== leaseToken) return { state: 'in_progress', run: current, results }
    // מתג חירום / שינוי היקף הכתיבה באמצע ריצה: לא מתחילים צעד חדש, והריצה נשמרת כחלקית (ניתנת להמשך)
    if (shouldAbort && !aborted && await shouldAbort()) aborted = true
    if (aborted) break
    const cur = current.steps?.[step.id]
    if (cur?.status === 'done') { results[step.id] = cur.result; continue }
    if ((step.dependsOn || []).some((d) => !(d in results))) continue

    if (cur && (cur.status === 'inflight' || cur.status === 'unknown') && !step.safeToRetry) {
      if (!step.recover) { await setStep(step.id, { status: 'unknown' }); continue }
      let found
      try { found = await step.recover(ctx) } catch (err) { await setStep(step.id, { status: 'unknown', error: brief(err) }); continue }
      if (found?.found) { results[step.id] = found.result; await setStep(step.id, { status: 'done', result: found.result, recovered: true }); continue }
    }

    if (!(await setStep(step.id, { status: 'inflight', attempts: (cur?.attempts || 0) + 1, error: null }))) return { state: 'in_progress' }
    try {
      const result = (await step.perform(ctx)) ?? {}
      results[step.id] = result
      await setStep(step.id, { status: 'done', result })
    } catch (err) {
      await setStep(step.id, { status: isDefinitive(err) ? 'failed' : 'unknown', error: brief(err) })
    }
  }

  const last = await mutate(store, runKey, (v) => {
    if (v.status !== 'running' || v.lease?.token !== leaseToken) return null
    v.status = steps.every((s) => v.steps[s.id]?.status === 'done') ? 'done' : 'partial'
    v.lease = null
    return v
  })
  if (!last) {
    const current = await loadRun({ store, runKey })
    return { state: current?.status === 'abandoned' ? 'abandoned' : 'in_progress', run: current, results }
  }
  const run = last.value
  const needsManual = Object.entries(run?.steps || {}).filter(([, s]) => s.status === 'unknown').map(([id]) => id)
  return { state: run?.status === 'done' ? 'done' : 'partial', run, results, needsManual, ...(aborted ? { aborted: true } : {}) }
}

/** ויתור על ריצה חלקית: לא מוחק ולא סוגר דבר ב-GitHub; מחזיר מה שנוצר כדי שיטופל ידנית */
export async function abandonRun({ store, runKey, now = Date.now }) {
  const rec = await mutate(store, runKey, (v) => { v.status = 'abandoned'; v.lease = null; v.abandonedAt = iso(now()); return v })
  if (!rec) return { ok: false, created: [] }
  const created = Object.entries(rec.value.steps).filter(([, s]) => s.status === 'done').map(([id, s]) => ({ id, result: s.result }))
  return { ok: true, created }
}
