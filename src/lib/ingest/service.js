/**
 * הרכבת שירות הקליטה: מקלט webhook, עיבוד תיבת נכנסים, sweep, reconcile והרצת התור. לא מחובר לשום route ולא פרוס.
 * הרכבה בפריסה (אחרי אישור owner): route אחד שקורא `service.receiveWebhook({headers, rawBody})` עם הגוף הגולמי (Buffer),
 * וקרון/תהליך שקורא ל-processInbox, drain ו-reconcile. כל המצב באחסון: אתחול מחדש בטוח.
 *
 * מתגי בטיחות: dry-run כברירת מחדל (config.js); OTZ_INGEST_DISABLE=all; דגל kill באחסון (setKill); הקבלה של webhook עם
 * חתימה לא תקינה נדחית 401 לפני כל גישה לאחסון; משלוח כפול (אותו X-GitHub-Delivery) לא מעובד שוב.
 */
import { audit } from './audit.js'
import { repoDecision } from './repos.js'
import { applyEnvelope, reduceWebhook } from './events.js'
import { drain } from './executor.js'
import { backoffMs } from './rateLimit.js'
import { bodyHash, verifySignature } from './signature.js'
import { buildCoverageReport } from './coverage.js'
import { createOpSink, evaluateAlerts, listScanFailures, reconcileIncremental, reconcileOpenSets, seedReconcileCursors, sweep } from './sync.js'
import { isEventDisabled } from './config.js'

/** שמירה: יומן הכתיבות נדרש ליממה מתגלגלת בלבד; יומן הביקורת גדל בכל רענון שעתי ולכן מוגבל. מזהי מסירה פגים לפי expiresAt (7 ימים). */
const RETENTION = Object.freeze({ writesMs: 2 * 24 * 3600 * 1000, auditMs: 30 * 24 * 3600 * 1000 })

/** כמה זמן מותר שיעבור בלי הרצה מוצלחת לפני התראה (קרון שלא הוגדר או נופל). tick = הרצת התיבה, כל דקה. */
const STALE_AFTER_MS = Object.freeze({ tick: 15 * 60 * 1000, incremental: 3600 * 1000, hourly: 3 * 3600 * 1000, nightly: 36 * 3600 * 1000 })
const RUN_NAMES = Object.freeze(Object.keys(STALE_AFTER_MS))

const hdr = (headers, name) => {
  if (!headers) return undefined
  if (typeof headers.get === 'function') return headers.get(name) ?? undefined
  const k = Object.keys(headers).find((x) => x.toLowerCase() === name)
  return k ? headers[k] : undefined
}

export function createIngestService({ store, cfg, projectsCfg, secret, github = null, writer = null, getRegistry = null, clock = Date.now, sleep, rand = Math.random, incomingIssue = null, issueProgress = null }) {
  /** מונים לניטור (קירוב: קריאה-שינוי-כתיבה לא אטומית בין תהליכים; הערכים לתצוגה והתראות, לא לחיוב). */
  const count = async (name, n = 1) => { const m = (await store.getState('metrics')) ?? {}; m[name] = (m[name] ?? 0) + n; m.updatedAt = clock(); await store.putState('metrics', m) }
  /** רושם מתי כל משימה רצה והאם הסתיימה (לדוח התפעולי ולהתראה על קרון שלא רץ). ריצה חלקית או כושלת אינה מוחקת את מועד ההצלחה האחרון. */
  const recorded = async (name, fn) => {
    const at = clock()
    const save = async (rec) => {
      const prev = await store.getState(`run:${name}`)
      await store.putState(`run:${name}`, { ...rec, at, lastOkAt: rec.ok ? at : prev?.lastOkAt ?? null })
      if (!(await store.getState('run:first'))) await store.putState('run:first', { at })
    }
    try {
      const r = await fn()
      const stoppedBy = r.stoppedBy ?? null
      const partial = Boolean(r.partial || r.sweep?.partial)
      const allFailed = Boolean(r.failedRepos?.length) && r.failedRepos.length >= (r.repos ?? 0) // מאגר בודד שנכשל מדווח בנפרד
      await save({ ok: !stoppedBy && !partial && !allFailed, stoppedBy, partial, failedRepos: r.failedRepos?.length ?? 0 })
      if (r.openOnGithub && !partial && !r.failedRepos.length) await store.putState('openOnGithub', { ...r.openOnGithub, at }) // רק ספירה שלמה
      return r
    } catch (e) { await save({ ok: false, stoppedBy: 'error', partial: true, error: String(e.code ?? e.name).slice(0, 60) }); throw e }
  }
  const isKilled = async () => cfg.killAll || Boolean((await store.getState('kill'))?.on)
  const sinkCtx = () => { const now = clock(); const sink = createOpSink({ store, cfg, now }); return { sink, ctx: { store, cfg, projectsCfg, now, sink, github, getRegistry, canonicalize: Boolean(github), incomingIssue, issueProgress } } }

  const runInbox = async (max) => {
    const rep = { processed: 0, retried: 0, dead: 0, ignored: 0 }
    if (await isKilled()) return { ...rep, stoppedBy: 'kill_switch' }
    const entries = await store.inboxClaim(clock(), max, cfg.queue.opLeaseMs)
    for (const e of entries) {
      const { ctx } = sinkCtx()
      if (isEventDisabled(cfg, e.event, e.action)) { await store.inboxAck(e.id); await store.markDelivery(e.id, 'processed', ctx.now); rep.ignored += 1; continue }
      try {
        const r = await applyEnvelope(e.envelope, ctx)
        await store.inboxAck(e.id)
        await store.markDelivery(e.id, 'processed', clock())
        rep.processed += 1; await count('processed')
        if (r.outcome === 'ignored') rep.ignored += 1
      } catch (err) {
        const now = clock()
        const dead = e.attempts >= cfg.queue.maxAttempts || err.name === 'TypeError'
        await store.inboxFail(e.id, { now, retryAt: now + backoffMs(e.attempts, rand), error: err.message, dead })
        await audit(store, now, { event: 'webhook', decision: dead ? 'dead_letter' : 'retry', delivery: e.id, error: err.code ?? err.name })
        if (dead) { rep.dead += 1; await count('dead_webhooks') } else { rep.retried += 1; await count('webhook_retries') }
      }
    }
    return rep
  }

  const runReconcile = async (mode) => {
    if (await isKilled()) return { stoppedBy: 'kill_switch' }
    const { sink, ctx } = sinkCtx()
    const base = { store, github, cfg, projectsCfg, now: ctx.now, sink, issueProgress }
    if (mode === 'incremental') return reconcileIncremental(base)
    if (mode === 'hourly') return reconcileOpenSets(base)
    const s = await sweep({ ...base, force: true })
    await seedReconcileCursors({ store, now: ctx.now })
    await store.purgeDeliveries(ctx.now)
    await store.purgeWrites(ctx.now - RETENTION.writesMs)
    await store.purgeAudit(ctx.now - RETENTION.auditMs)
    return { sweep: s, ...(await reconcileOpenSets({ ...base, skipDiscovery: true })) }
  }

  /** פער בין GitHub ללוחות, לפי סוג. openOnGithub נמדד בהשוואה השעתית/הלילית האחרונה שהושלמה (null אם אין); השאר מהאחסון עכשיו. */
  const boardGap = async () => {
    const measured = await store.getState('openOnGithub')
    const out = { measuredAt: measured?.at ?? null }
    for (const key of ['issues', 'pullRequests']) {
      const open = (await store.listItems(key)).filter((i) => i.state === 'open' && (key === 'issues') === (i.kind === 'issue') && i.phase !== 'deleted' && !i.transferredTo)
      const n = (phases) => open.filter((i) => phases.includes(i.phase)).length
      const [onBoard, removedByHuman] = [n(['added']), n(['removed_by_human'])]
      const openOnGithub = measured?.[key] ?? null
      out[key] = { openOnGithub, onBoard, waiting: n(['queued', 'planned']), removedByHuman, missing: openOnGithub == null ? null : Math.max(0, openOnGithub - onBoard - removedByHuman) }
    }
    return out
  }

  return {
    async setKill(on, reason = null) { await store.putState('kill', { on: Boolean(on), reason, at: clock() }); await audit(store, clock(), { event: 'control', decision: on ? 'kill_on' : 'kill_off', reason }) },

    /** @returns {{status:number, body:object}} */
    async receiveWebhook({ headers, rawBody }) {
      const now = clock()
      const size = typeof rawBody === 'string' ? Buffer.byteLength(rawBody) : rawBody?.length ?? 0
      if (size > cfg.receiver.maxBodyBytes) { return { status: 413, body: { error: 'payload_too_large' } } }
      const sig = verifySignature(secret, rawBody ?? '', hdr(headers, 'x-hub-signature-256'))
      if (!sig.ok) { return { status: 401, body: { error: sig.reason } } }
      const event = hdr(headers, 'x-github-event')
      const deliveryId = hdr(headers, 'x-github-delivery')
      if (!event || !deliveryId || !/^[0-9a-zA-Z-]{8,64}$/.test(deliveryId)) return { status: 400, body: { error: 'missing_event_or_delivery_id' } }
      if (await isKilled()) return { status: 202, body: { status: 'disabled' } }
      let payload
      try { payload = JSON.parse(typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8')) } catch { return { status: 400, body: { error: 'invalid_json' } } }
      if (isEventDisabled(cfg, event, payload?.action)) return { status: 202, body: { status: 'event_disabled' } }

      const claim = await store.claimDelivery(deliveryId, bodyHash(rawBody), now, cfg.receiver.deliveryLeaseMs)
      if (claim.status === 'duplicate') { await count('duplicates'); return { status: 200, body: { status: 'duplicate' } } }
      if (claim.status === 'conflict') {
        await count('rejected_replay_conflict')
        await audit(store, now, { event: 'webhook', decision: 'replay_conflict', delivery: deliveryId, ghEvent: event })
        return { status: 409, body: { error: 'delivery_id_reused_with_different_body' } }
      }
      const env = reduceWebhook(event, payload)
      if (env.invalid) {
        await store.markDelivery(deliveryId, 'failed', now)
        await audit(store, now, { event: 'webhook', decision: 'invalid_payload', delivery: deliveryId, ghEvent: event, reason: env.reason })
        return { status: 400, body: { error: 'invalid_payload' } }
      }
      if (env.ignored) {
        await store.markDelivery(deliveryId, 'processed', now)
        return { status: 202, body: { status: 'ignored', reason: env.reason } }
      }
      await store.inboxPut({ id: deliveryId, event, action: env.action, envelope: env, receivedAt: now })
      await store.markDelivery(deliveryId, 'received', now)
      await count('received')
      await audit(store, now, { event: 'webhook', decision: 'accepted', delivery: deliveryId, ghEvent: event, action: env.action })
      return { status: 202, body: { status: 'accepted' } }
    },

    /** מעבד אירועים מהתיבה. כשל זמני: ניסיון חוזר עם backoff; כשל קבוע או חריגה ממספר הניסיונות: dead letter. */
    async processInbox({ max = 50 } = {}) {
      return recorded('tick', () => runInbox(max))
    },

    async sweep(opts = {}) {
      if (!github) throw new Error('sweep requires a github reader')
      if (await isKilled()) return { stoppedBy: 'kill_switch' }
      const { sink, ctx } = sinkCtx()
      const rep = await sweep({ ...opts, store, github, cfg, projectsCfg, now: ctx.now, sink, issueProgress })
      await seedReconcileCursors({ store, now: ctx.now })
      return { ...rep, planned: cfg.dryRun ? sink.planned.length : undefined, enqueued: cfg.dryRun ? undefined : sink.counts }
    },

    /** mode: incremental (כל 15 דקות) | hourly (השוואת קבוצות) | nightly (סריקה מלאה + השוואה). */
    async reconcile({ mode = 'incremental' } = {}) {
      if (!github) throw new Error('reconcile requires a github reader')
      if (!['incremental', 'hourly', 'nightly'].includes(mode)) throw new Error(`unknown reconcile mode ${mode}`)
      return recorded(mode, () => runReconcile(mode))
    },

    /** דוח כיסוי לפי מאגר וסוג פריט (קריאה מהאחסון בלבד). */
    async coverage() { return buildCoverageReport({ store, cfg, projectsCfg, now: clock() }) },

    async drain(opts = {}) {
      if (!writer || !getRegistry) return { stoppedBy: 'no_writer', executedSteps: 0 }
      const checkIssueProgress = async (op) => {
        const repo = await store.getRepo(op.content.repoNodeId)
        if (!issueProgress || !repoDecision(repo, cfg).include) return null
        return issueProgress(repo, { nodeId: op.content.nodeId, number: op.content.number, key: op.content.key, kind: 'issue' })
      }
      const r = await drain({ store, cfg, projectsCfg, writer, getRegistry, clock, sleep, rand, ...opts, checkIssueProgress })
      await store.putState('registryProblems', r.problems ?? [])
      return r
    },

    /** מצב תפעולי מהאחסון בלבד. השדות runs / repos / items / inbox / writes הם מספרים בלי שמות מאגרים (PLAN §19). */
    async health() {
      const now = clock()
      const [installation, pending, scanFailures, inboxAll, registryProblems, killed, first, cov] = await Promise.all([
        store.getState('installation'), store.listOps({ status: 'pending' }), listScanFailures(store), store.listInbox(), store.getState('registryProblems'), isKilled(), store.getState('run:first'), buildCoverageReport({ store, cfg, projectsCfg, now }),
      ])
      const runs = Object.fromEntries((await Promise.all(RUN_NAMES.map(async (n) => [n, await store.getState(`run:${n}`)]))).filter(([, r]) => r))
      const oldest = pending.reduce((m, o) => Math.min(m, o.createdAt ?? now), now)
      const inbox = { pending: 0, inProgress: 0, dead: 0 }
      for (const e of inboxAll) inbox[e.status === 'in_progress' ? 'inProgress' : e.status] += 1
      const queue = { pending: pending.length, inProgress: await store.countOps('in_progress'), dead: await store.countOps('dead') }
      const staleRuns = killed || !github ? [] : !first ? ['all'] : RUN_NAMES.filter((n) => now - (runs[n]?.lastOkAt ?? first.at) > STALE_AFTER_MS[n])
      return {
        mode: cfg.dryRun ? 'dry-run' : 'live', killed,
        queue, inboxDead: inbox.dead, inbox, scanFailures,
        runs,
        repos: { total: cov.totals.repos, accessible: cov.repos.filter((r) => ['active', 'archived'].includes(r.registryState)).length, scanned: cov.totals.covered, notScanned: cov.totals.pending, failed: cov.totals.failed, excluded: cov.totals.excluded },
        items: await boardGap(),
        writes: { lastHour: await store.countWrites(now - 3600 * 1000), lastMinute: await store.countWrites(now - 60 * 1000), perHour: cfg.limits.writesPerHour, perMinute: cfg.limits.writesPerMinute },
        metrics: (await store.getState('metrics')) ?? {},
        breaker: await store.getState('breaker'),
        quota: github?.rate ?? null,
        installation,
        alerts: evaluateAlerts({ report: {}, cfg, installation, staleRuns, registryProblems: registryProblems ?? [], quota: github?.rate ?? null, oldestPendingAgeMs: now - oldest, scanFailures, deadOps: queue.dead, deadInbox: inbox.dead }),
      }
    },
  }
}
