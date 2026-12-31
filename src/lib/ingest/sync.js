/**
 * גילוי מאגרים, קליטה ראשונית (sweep) ו-reconciliation. הכל מנוהל סמנים (cursors) באחסון: הפסקה וחזרה ממשיכות מאותה נקודה.
 * כל שלב קורא מ-GitHub דרך reader (githubRead.js, GET בלבד) וכותב רק למצב הפנימי ולתור; כתיבה ל-GitHub נעשית רק ב-drain.
 *
 * כשל חלקי: מאגר שנכשל נרשם ב-report.failedRepos והסריקה ממשיכה במאגרים האחרים; הסמן שלו לא מתקדם. מכסת קריאה נמוכה או תקרת
 * בקשות עוצרים נקי (partial=true) עם סמן לחידוש.
 */
import { projectForKind } from '../projects/projectConfig.js'
import { audit } from './audit.js'
import { handleTransfer, ingestItem } from './events.js'
import { displayKey } from './items.js'
import { reconcileRegistry, repoChangeAlerts, repoDecision } from './repos.js'

const DAY = 24 * 3600 * 1000
const PHASES = Object.freeze(['issues_open', 'prs_open', 'issues_closed', 'prs_closed'])
const PHASE_ARGS = Object.freeze({
  issues_open: { kind: 'issue', state: 'open' },
  prs_open: { kind: 'pr', state: 'open' },
  issues_closed: { kind: 'issue', state: 'closed' },
  prs_closed: { kind: 'pr', state: 'closed' },
})

/** סינק פעולות: במצב dry-run אוסף ורושם would_write; אחרת מכניס לתור (אידמפוטנטי). */
export function createOpSink({ store, cfg, now }) {
  const planned = []
  const counts = { enqueued: 0, duplicate: 0, merged: 0, dead_letter_exists: 0 }
  return {
    planned, counts,
    async push(ops) {
      for (const op of ops) {
        if (cfg.dryRun) {
          planned.push(op)
          await audit(store, now, { event: 'write', decision: 'would_write', op: op.opKey, type: op.type, project: op.project, item: op.content.key, fields: Object.keys(op.fields) })
        } else {
          const r = await store.enqueueOp(op, now)
          counts[r.status] = (counts[r.status] ?? 0) + 1
        }
      }
    },
  }
}

/** גילוי מאגרי הארגון ועדכון הרישום. מאגר שנעלם נבדק ב-GET /repositories/{id}. */
export async function discoverRepos({ store, github, cfg, now }) {
  const listing = await github.listOrgRepos(cfg.org)
  const previous = await store.listRepos()
  const probes = {}
  if (listing.complete) {
    const seen = new Set(listing.repos.map((r) => r.nodeId))
    for (const prev of previous) {
      if (seen.has(prev.nodeId) || prev.state === 'deleted' || !prev.id) continue
      try { probes[prev.nodeId] = await github.getRepoById(prev.id) } catch { probes[prev.nodeId] = { status: 0 } }
    }
  }
  const { records, changes } = reconcileRegistry(previous, listing.repos, { now, complete: listing.complete, org: cfg.org, probes, thresholds: cfg.registry })
  for (const r of records) await store.putRepo(r)
  const trackedByRepo = {}
  for (const k of ['issues', 'pullRequests']) for (const i of await store.listItems(k)) trackedByRepo[i.repoNodeId] = (trackedByRepo[i.repoNodeId] ?? 0) + 1
  const alerts = repoChangeAlerts(changes, trackedByRepo, cfg)
  for (const c of changes) await audit(store, now, { event: 'repo', decision: c.type, ...c })
  const newRepos = changes.filter((c) => c.type === 'new').map((c) => c.fullName)
  return { records, changes, alerts, newRepos, complete: listing.complete, error: listing.error ?? null }
}

// ---------- כשלי סריקה: נשמרים באחסון ונבדקים מחדש עם backoff (לא תלויים בזיכרון תהליך) ----------
const failKey = (nodeId) => `scanfail:${nodeId}`

/** רשומת כשל סריקה פעילה של מאגר, או null. */
export async function getScanFailure(store, nodeId) {
  const f = await store.getCursor(failKey(nodeId))
  return f && !f.cleared ? f : null
}
async function recordScanFailure(store, cfg, repo, error, now, detail = '') {
  const prev = await getScanFailure(store, repo.nodeId)
  const attempts = (prev?.attempts ?? 0) + 1
  const delay = Math.min(cfg.scanRetry.maxMs, cfg.scanRetry.baseMs * 2 ** (attempts - 1))
  const rec = { attempts, firstFailedAt: prev?.firstFailedAt ?? now, lastFailedAt: now, nextRetryAt: now + delay, error: String(error).slice(0, 200), detail: String(detail).slice(0, 200), repo: repo.fullName }
  await store.putCursor(failKey(repo.nodeId), rec, now)
  await audit(store, now, { event: 'scan', decision: 'repo_scan_failed', repo: repo.fullName, attempts, error: rec.error, nextRetryAt: rec.nextRetryAt })
  return rec
}
async function clearScanFailure(store, repo, now) {
  if (await getScanFailure(store, repo.nodeId)) {
    await store.putCursor(failKey(repo.nodeId), { cleared: true, clearedAt: now }, now)
    await audit(store, now, { event: 'scan', decision: 'repo_scan_recovered', repo: repo.fullName })
  }
}
/** מאגרים שהסריקה שלהם נכשלה ועדיין לא התאוששו (לניטור ולדוח כיסוי). */
export async function listScanFailures(store) {
  const out = []
  for (const r of await store.listRepos()) { const f = await getScanFailure(store, r.nodeId); if (f) out.push({ nodeId: r.nodeId, ...f }) }
  return out
}

const sweepPhases = (cfg) => PHASES.filter((p) => cfg.policy.closedBackfillDays > 0 || PHASE_ARGS[p].state === 'open')

/**
 * סורק מאגר אחד מהסמן שלו. מחזיר {status:'done'|'stopped'|'failed', ...}. לא זורק על כשל מאגר (נרשם כשל נמשך עם backoff);
 * מחזיר stopped כשהמכסה/התקרה עוצרות את כל הסריקה.
 */
async function sweepRepo({ repo, store, github, cfg, projectsCfg, now, sink, rep, startRequests, maxItems, maxRequests, force }) {
  const bump = (o, k) => { o[k] = (o[k] ?? 0) + 1 }
  const cursorKey = `sweep:${repo.nodeId}`
  const phases = sweepPhases(cfg)
  let cur = await store.getCursor(cursorKey)
  const decision = repoDecision(repo, cfg)
  if (!decision.include) { bump(rep.reposSkipped, decision.reason); return { status: 'skipped' } }
  if (cur?.done && !force && !repo.needsSweep) { bump(rep.reposSkipped, 'already_swept'); return { status: 'skipped' } }
  // בלי גיבוי סגורים: מאגר שאין בו פריטים פתוחים אין מה לסרוק (open_issues_count כולל PRs). מסמנים כנסרק כדי שה-reconcile יעקוב.
  if (cfg.policy.closedBackfillDays === 0 && repo.openIssuesCount === 0) {
    await store.putCursor(cursorKey, { done: true, completedAt: now, skipped: 'no_open_items' }, now)
    await store.putRepo({ ...repo, needsSweep: false })
    bump(rep.reposSkipped, 'no_open_items'); rep.reposCovered += 1
    return { status: 'done' }
  }
  if (!cur || cur.done || force || !phases.includes(cur.phase)) cur = { runId: now, phase: phases[0], page: 1, done: false }
  const stopWith = async (why, phase, page) => { await store.putCursor(cursorKey, { ...cur, phase, page, stats }, now); rep.partial = true; rep.stoppedBy = why; rep.resumeFrom = repo.fullName; return { status: 'stopped' } }
  const ctx = { store, cfg, projectsCfg, now, sink }
  const stats = cur.stats ?? { items: 0, byDecision: {}, skipped: {} }
  try {
    for (let pi = phases.indexOf(cur.phase); pi < phases.length; pi++) {
      const phase = phases[pi]
      let page = pi === phases.indexOf(cur.phase) ? cur.page : 1
      let signals = null
      for (;;) {
        if (github.requests - startRequests >= maxRequests) return stopWith('max_requests', phase, page)
        if (github.lowQuota?.()) return stopWith('quota_low', phase, page)
        if (rep.items >= maxItems) return stopWith('max_items', phase, page)
        const args = PHASE_ARGS[phase]
        const closed = args.state === 'closed'
        const cutoff = now - cfg.policy.closedBackfillDays * DAY
        const res = await github.listItems(repo, { ...args, page, since: closed ? new Date(cutoff).toISOString() : null, stopBefore: closed ? cutoff : null })
        if (res.gone) break
        if (phase === 'prs_open' && res.items.length && signals == null) signals = await loadSignals(github, repo, rep)
        for (const item of res.items) {
          rep.items += 1; stats.items += 1
          const plan = await ingestItem(item, ctx, { repoRec: repo, source: `sweep:${phase}`, enrichment: signals?.get(item.nodeId) ?? {} })
          bump(rep.byDecision, plan.action); bump(stats.byDecision, plan.action)
          if (plan.action === 'skip') { bump(rep.skipped, plan.reason); bump(stats.skipped, plan.reason) }
        }
        await store.putCursor(cursorKey, { ...cur, phase, page: page + 1, stats }, now)
        if (!res.hasNext) break
        page += 1
      }
    }
    await store.putCursor(cursorKey, { runId: cur.runId, done: true, completedAt: now, stats }, now)
    await store.putRepo({ ...(await store.getRepo(repo.nodeId)), needsSweep: false })
    await clearScanFailure(store, repo, now)
    rep.reposSwept += 1; rep.reposCovered += 1
    return { status: 'done' }
  } catch (e) {
    if (e.code === 'RATE_LIMITED') { rep.failedRepos.push({ repo: repo.fullName, error: e.code }); rep.partial = true; rep.stoppedBy = 'rate_limited'; rep.resumeFrom = repo.fullName; return { status: 'stopped' } }
    const f = await recordScanFailure(store, cfg, repo, e.code ?? e.message, now, e.message)
    rep.failedRepos.push({ repo: repo.fullName, error: e.code ?? e.message, detail: String(e.message).slice(0, 200), attempts: f.attempts, nextRetryAt: f.nextRetryAt })
    return { status: 'failed' }
  }
}

/** שדות PR (GraphQL). כשל לא-מכסה לא עוצר: הפריטים נקלטים בלי העשרה ומסומנים לרענון (signalsAt=null). */
async function loadSignals(github, repo, rep) {
  if (!github.hasSignals) { rep.enrichment = 'unavailable'; return new Map() }
  try { const m = await github.listPrSignals(repo); rep.enrichment = 'ok'; return m } catch (e) {
    if (e.code === 'RATE_LIMITED') throw e
    rep.enrichmentFailedRepos = [...(rep.enrichmentFailedRepos ?? []), repo.fullName]
    return new Map()
  }
}

/**
 * קליטה ראשונית של כל המאגרים הכלולים, בקבוצות מבוקרות (maxItems / maxRequests) עם סמן לכל מאגר. מחדש מהסמן אלא אם force.
 * מאגר שנכשל נרשם עם backoff (scanfail:) ונבדק שוב בריצה הבאה כשמגיע זמנו. fork הוא מאגר רגיל (אין החרגה בגלל fork).
 * @param {object} d { store, github, cfg, projectsCfg, now, sink, maxItems?, maxRequests?, force?, skipDiscovery?, ignoreBackoff?, only? }
 */
export async function sweep(d) {
  const { store, github, cfg, projectsCfg, now, sink, maxItems = Infinity, maxRequests = Infinity, force = false, ignoreBackoff = false, only = null } = d
  const rep = { repos: 0, reposSwept: 0, reposCovered: 0, reposSkipped: {}, items: 0, byDecision: {}, skipped: {}, failedRepos: [], partial: false, stoppedBy: null, resumeFrom: null, discovery: null, enrichment: null }
  const startRequests = github.requests
  if (!d.skipDiscovery) rep.discovery = await discoverRepos({ store, github, cfg, now })
  const repos = (await store.listRepos()).filter((r) => !only || only.includes(r.nodeId)).sort((a, b) => a.fullName.localeCompare(b.fullName))
  rep.repos = repos.length
  for (const repo of repos) {
    const fail = await getScanFailure(store, repo.nodeId)
    if (fail && !ignoreBackoff && !force && fail.nextRetryAt > now) { rep.reposSkipped.retry_backoff = (rep.reposSkipped.retry_backoff ?? 0) + 1; continue }
    const r = await sweepRepo({ repo, store, github, cfg, projectsCfg, now, sink, rep, startRequests, maxItems, maxRequests, force })
    if (r.status === 'stopped') return rep
  }
  return rep
}

/**
 * reconcile מצטבר: לכל מאגר כלול, פריטים שהשתנו מאז הסמן (issues עם since; PRs לפי updated עד הסמן).
 * הסמן מתקדם לזמן ההתחלה של הריצה (לא לסיומה), כדי לא להשאיר חור.
 */
export async function reconcileIncremental(d) {
  const { store, github, cfg, projectsCfg, now, sink } = d
  const rep = { repos: 0, items: 0, byDecision: {}, failedRepos: [], retriedScans: 0, partial: false, stoppedBy: null }
  const ctx = { store, cfg, projectsCfg, now, sink, issueProgress: d.issueProgress }
  if (!d.skipDiscovery) await discoverRepos({ store, github, cfg, now })
  for (const repo of (await store.listRepos()).sort((a, b) => a.fullName.localeCompare(b.fullName))) {
    if (!repoDecision(repo, cfg).include) continue
    const key = `recon:${repo.nodeId}`
    let since = await store.getCursor(key)
    if (!since) {
      const done = await store.getCursor(`sweep:${repo.nodeId}`)
      if (done?.done && done.skipped !== 'excluded') { since = { at: done.completedAt ?? now }; await store.putCursor(key, since, now) } // נסרק, רק חסר סמן (למשל הרצת sweep בלי seed)
    }
    if (!since) {
      // מאגר שעוד לא נסרק (כשל בסריקה הראשונית, או מאגר חדש שהתגלה): מנסים שוב כשמגיע זמן ה-backoff, ולא משאירים אותו בחוץ לנצח.
      const fail = await getScanFailure(store, repo.nodeId)
      if (fail && fail.nextRetryAt > now) continue
      const srep = { reposSwept: 0, reposCovered: 0, reposSkipped: {}, items: 0, byDecision: {}, skipped: {}, failedRepos: [], partial: false, stoppedBy: null, resumeFrom: null }
      const r = await sweepRepo({ repo, store, github, cfg, projectsCfg, now, sink, rep: srep, startRequests: github.requests, maxItems: Infinity, maxRequests: Infinity, force: false })
      if (r.status !== 'skipped') rep.retriedScans += 1
      rep.items += srep.items
      rep.failedRepos.push(...srep.failedRepos)
      if (r.status === 'stopped') { rep.partial = true; rep.stoppedBy = srep.stoppedBy; return rep }
      if (r.status !== 'done') continue
      await store.putCursor(key, { at: now }, now)
      continue
    }
    rep.repos += 1
    try {
      let signals = null
      for (const kind of ['issue', 'pr']) {
        for (let page = 1; ; page++) {
          if (github.lowQuota?.()) { rep.partial = true; rep.stoppedBy = 'quota_low'; return rep }
          const res = await github.listItems(repo, { kind, state: 'all', page, since: new Date(since.at).toISOString(), stopBefore: since.at })
          for (const item of res.items) {
            rep.items += 1
            if (item.kind === 'pr' && item.state === 'open' && signals == null) signals = await loadSignals(github, repo, {})
            const plan = await ingestItem(item, ctx, { repoRec: repo, source: 'reconcile:incremental', enrichment: signals?.get(item.nodeId) ?? {} })
            rep.byDecision[plan.action] = (rep.byDecision[plan.action] ?? 0) + 1
          }
          if (!res.hasNext || res.gone) break
        }
      }
      await store.putCursor(key, { at: now }, now)
    } catch (e) {
      rep.failedRepos.push({ repo: repo.fullName, error: e.code ?? e.message })
      if (e.code === 'RATE_LIMITED') { rep.partial = true; rep.stoppedBy = 'rate_limited'; return rep }
    }
  }
  return rep
}

/** מסמן את נקודת ההתחלה של reconcile מצטבר לכל המאגרים שנסרקו (נקרא אחרי sweep מלא). */
export async function seedReconcileCursors({ store, now }) {
  for (const repo of await store.listRepos()) {
    const c = await store.getCursor(`sweep:${repo.nodeId}`)
    if (c?.done && c.skipped !== 'excluded' && !(await store.getCursor(`recon:${repo.nodeId}`))) await store.putCursor(`recon:${repo.nodeId}`, { at: c.completedAt ?? now }, now)
  }
}

/**
 * reconcile שעתי: השוואת קבוצת הפתוחים ב-GitHub מול המצב, בשני הכיוונים. מחזיר {missing, stale, added, skipped, deferred}.
 *  missing: פתוח ב-GitHub ואינו בלוח (לא נרשם, planned, או queued בלי פעולה בתור) ← מתוכנן להוספה.
 *  stale: רשום כפתוח אך אינו פתוח ב-GitHub ← מביאים את המצב האמיתי ומעדכנים; אם נעלם (נמחק/הועבר) ← מסומן deleted/superseded.
 */
export async function reconcileOpenSets(d) {
  const { store, github, cfg, projectsCfg, now, sink } = d
  const rep = { repos: 0, missing: 0, stale: 0, openOnGithub: { issues: 0, pullRequests: 0 }, added: 0, skipped: 0, enriched: 0, deferred: 0, failedRepos: [], alerts: [], partial: false }
  const ctx = { store, cfg, projectsCfg, now, sink, issueProgress: d.issueProgress }
  if (!d.skipDiscovery) await discoverRepos({ store, github, cfg, now })
  const pendingKeys = new Set([...(await store.listOps({ status: 'pending' })), ...(await store.listOps({ status: 'in_progress' }))].map((o) => o.supersedeKey))
  const tracked = (await Promise.all(['issues', 'pullRequests'].map((k) => store.listItems(k)))).flat()
  const trackedById = new Map(tracked.map((t) => [`${t.projectKey}:${t.nodeId}`, t]))
  const repos = await store.listRepos()
  for (const repo of repos) {
    if (!repoDecision(repo, cfg).include) continue
    rep.repos += 1
    const live = new Map()
    try {
      for (const kind of ['issue', 'pr']) {
        for (let page = 1; ; page++) {
          if (github.lowQuota?.()) { rep.partial = true; return rep }
          const res = await github.listItems(repo, { kind, state: 'open', page })
          for (const it of res.items) live.set(it.nodeId, it)
          if (!res.hasNext || res.gone) break
        }
      }
      let signals = new Map()
      if ([...live.values()].some((i) => i.kind === 'pr')) {
        try { signals = await loadSignals(github, repo, rep) } catch (e) { if (e.code === 'RATE_LIMITED') throw e }
      }
      for (const item of live.values()) {
        rep.openOnGithub[item.kind === 'pr' ? 'pullRequests' : 'issues'] += 1
        const projectKey = projectForKind(projectsCfg, item.kind).key
        const rec = trackedById.get(`${projectKey}:${item.nodeId}`)
        const onBoard = rec && (rec.phase === 'added' || (rec.phase === 'queued' && pendingKeys.has(`add_item:${projectKey}:${item.nodeId}`)))
        if (onBoard) {
          // כבר בלוח: מרעננים רק את שדות ה-PR (CI, סקירה, התנגשויות, ממתין) כשיש אותות טריים; ingestItem אידמפוטנטי.
          if (item.kind === 'pr' && signals.has(item.nodeId)) { await ingestItem(item, ctx, { repoRec: repo, source: 'reconcile:enrich', enrichment: signals.get(item.nodeId) }); rep.enriched += 1 }
          rep.skipped += 1; continue
        }
        if (rec && (rec.phase === 'removed_by_human' || rec.phase === 'deleted' || rec.transferredTo)) { rep.skipped += 1; continue }
        const plan = await ingestItem(item, ctx, { repoRec: repo, source: 'reconcile:open_sets', enrichment: signals.get(item.nodeId) ?? {} })
        if (plan.action === 'add' || plan.action === 'update') { rep.missing += 1; rep.added += plan.ops.length } else rep.skipped += 1
      }
      for (const rec of tracked.filter((t) => t.repoNodeId === repo.nodeId && t.state === 'open' && !live.has(t.nodeId) && ['added', 'queued', 'planned'].includes(t.phase) && !t.transferredTo)) {
        rep.stale += 1
        const item = await github.getItem(repo, rec.kind, rec.number)
        const newRepo = item?.movedTo ? repos.find((r) => r.fullName.toLowerCase() === item.movedTo.toLowerCase()) : null
        if (item && item.nodeId === rec.nodeId) await ingestItem(item, ctx, { repoRec: repo, source: 'reconcile:stale' })
        else if (newRepo) { // הועבר, וה-webhook אבד: אותו טיפול כמו באירוע (קשר ישן←חדש והעתקת Status/תחום/ממתין)
          const { movedTo: _m, ...moved } = item
          const newItem = { ...moved, repoNodeId: newRepo.nodeId, repoFullName: newRepo.fullName, repoPrivate: newRepo.private, key: displayKey(newRepo.fullName, item.number) }
          await handleTransfer({ item: { nodeId: rec.nodeId, key: rec.key }, transfer: { newItem, newRepo } }, ctx)
        }
        else await store.putItem({ ...rec, phase: (await store.getLineageFrom(rec.nodeId)).length ? rec.phase : 'deleted', transferredTo: (await store.getLineageFrom(rec.nodeId))[0]?.toNodeId ?? rec.transferredTo ?? null }, { expectV: rec.v })
      }
    } catch (e) {
      rep.failedRepos.push({ repo: repo.fullName, error: e.code ?? e.message })
      if (e.code === 'RATE_LIMITED') { rep.partial = true; return rep }
    }
  }
  rep.deferred = (await store.countOps('pending')) + (await store.countOps('in_progress'))
  rep.alerts = evaluateAlerts({ report: rep, cfg, scanFailures: await listScanFailures(store), deadOps: await store.countOps('dead') })
  return rep
}

/** התראות לפי §15.10: diff גדול, מכסה נמוכה, תור ישן. טהור. */
export function evaluateAlerts({ report = {}, cfg, quota = null, oldestPendingAgeMs = 0, scanFailures = [], deadOps = 0, deadInbox = 0, installation = null, staleRuns = [], registryProblems = [] }) {
  const alerts = []
  for (const task of staleRuns) alerts.push({ code: 'sync_stale', task, he: task === 'all' ? 'אף משימת סנכרון עוד לא רצה: לבדוק שהקרון מוגדר בשרת' : `המשימה ${task} לא הסתיימה בהצלחה בזמן הצפוי: לבדוק את הקרון ואת היומן` })
  if (registryProblems.length) alerts.push({ code: 'registry_problems', he: 'שדה או אפשרות חסרים בלוח: אין כתיבה עד שהבעיה נפתרת', problems: registryProblems })
  if (installation && installation.status !== 'active') alerts.push({ code: 'installation_inactive', he: installation.status === 'deleted' ? 'ה-App הוסר מהארגון: אין קליטה ואין כתיבה' : 'התקנת ה-App מושעית: אין קליטה ואין כתיבה', since: installation.at })
  if (installation?.permissionProblems?.length) alerts.push({ code: 'installation_permissions', he: 'הרשאות ה-App אינן תואמות את המינימום המוגדר', problems: installation.permissionProblems })
  for (const f of scanFailures) if (f.attempts >= cfg.scanRetry.alertAttempts) alerts.push({ code: 'repo_scan_failing', repo: f.repo, attempts: f.attempts, he: `סריקת המאגר ${f.repo} נכשלת ${f.attempts} פעמים ברצף (${f.error})` })
  if (deadOps > 0) alerts.push({ code: 'dead_ops', he: `${deadOps} פעולות כתיבה בתור המתים`, count: deadOps })
  if (deadInbox > 0) alerts.push({ code: 'dead_webhooks', he: `${deadInbox} אירועי webhook בתור המתים`, count: deadInbox })
  const diff = (report.missing ?? 0) + (report.stale ?? 0)
  if (diff > cfg.alerts.diffItems) alerts.push({ code: 'reconcile_diff', he: `reconcile מצא ${diff} פריטים חסרים או לא מעודכנים`, diff })
  if (quota && quota.limit && quota.remaining < quota.limit * cfg.alerts.quotaFraction) alerts.push({ code: 'quota_low', he: `נשארו ${quota.remaining} מתוך ${quota.limit} קריאות`, remaining: quota.remaining })
  if (oldestPendingAgeMs > cfg.alerts.queueAgeMs) alerts.push({ code: 'queue_old', he: `התור מבוגר מ-${Math.round(cfg.alerts.queueAgeMs / 60000)} דקות`, ageMs: oldestPendingAgeMs })
  return alerts
}
