/**
 * רישום מאגרים לפי repo node id (לא לפי שם) ומדיניות הכללה. טהור: אין רשת ואין אחסון.
 *
 * רשומה: { nodeId, id, name, fullName, previousNames[], private, fork, archived, state, reason, firstSeenAt, lastSeenAt,
 *          missingRuns, missingSince, needsSweep }
 * state: active | archived | inaccessible | deleted. "שינוי שם" הוא אירוע (change.type='renamed') ו-previousNames, לא מצב:
 * ה-id לא משתנה ולכן פריטי הלוח לא מושפעים.
 *
 * כלל בטיחות: מאגר מסומן כחסר רק מתוך רשימה שלמה (complete=true). רשימה חלקית (עימוד שנכשל) לא מחליטה על כלום.
 */

import { ruleFor } from './repoPolicy.js'

export const REPO_STATES = Object.freeze(['active', 'archived', 'inaccessible', 'deleted'])

function fromNormalized(r, now) {
  return {
    nodeId: r.nodeId, id: r.id, name: r.name, fullName: r.fullName, previousNames: [],
    private: r.private, fork: r.fork, archived: r.archived,
    state: r.archived ? 'archived' : 'active', reason: null,
    firstSeenAt: now, lastSeenAt: now, missingRuns: 0, missingSince: null, needsSweep: true,
    pushedAt: r.pushedAt ?? null, openIssuesCount: r.openIssuesCount ?? null,
  }
}

/** מעדכן רשומה קיימת מנתוני מאגר טריים; מחזיר [רשומה חדשה, שינויים]. */
function refreshRecord(prev, r, now) {
  const changes = []
  const next = { ...prev, lastSeenAt: now, missingRuns: 0, missingSince: null, pushedAt: r.pushedAt ?? prev.pushedAt ?? null, openIssuesCount: r.openIssuesCount ?? prev.openIssuesCount ?? null, id: r.id ?? prev.id }
  if (prev.fullName !== r.fullName) {
    changes.push({ type: 'renamed', nodeId: prev.nodeId, from: prev.fullName, to: r.fullName })
    next.previousNames = [...new Set([...(prev.previousNames ?? []), prev.fullName])]
    next.fullName = r.fullName
    next.name = r.name
  }
  if (prev.state === 'inaccessible' || prev.state === 'deleted') {
    changes.push({ type: 'restored', nodeId: prev.nodeId, from: prev.state })
    next.state = r.archived ? 'archived' : 'active'; next.reason = null; next.needsSweep = true
  }
  if (r.archived !== prev.archived) {
    changes.push({ type: r.archived ? 'archived' : 'unarchived', nodeId: prev.nodeId })
    next.archived = r.archived
    next.state = r.archived ? 'archived' : 'active'
    if (!r.archived) next.needsSweep = true
  }
  if (r.private !== prev.private) { changes.push({ type: 'visibility_changed', nodeId: prev.nodeId, private: r.private }); next.private = r.private }
  if (r.fork !== prev.fork) next.fork = r.fork
  return [next, changes]
}

/**
 * @param {object[]} previous רשומות קיימות
 * @param {object[]} discovered מאגרים מנורמלים (normalizeRepo) מרשימת הארגון
 * @param {{now:number, complete:boolean, org:string, probes?:Record<string,{status:number, ownerLogin?:string}>, thresholds:{deletedAfterMissingRuns:number, deletedAfterMissingMs:number}}} opts
 *   probes: תוצאת GET /repositories/{id} לכל מאגר שחסר ברשימה (לפי nodeId)
 * @returns {{records: object[], changes: object[]}}
 */
export function reconcileRegistry(previous, discovered, opts) {
  const { now, complete, org, probes = {}, thresholds } = opts
  const byId = new Map(previous.map((r) => [r.nodeId, r]))
  const seen = new Set()
  const out = new Map(previous.map((r) => [r.nodeId, r]))
  const changes = []
  for (const r of discovered) {
    seen.add(r.nodeId)
    const prev = byId.get(r.nodeId)
    if (!prev) {
      out.set(r.nodeId, fromNormalized(r, now))
      changes.push({ type: 'new', nodeId: r.nodeId, fullName: r.fullName, fork: r.fork, private: r.private })
      continue
    }
    const [next, ch] = refreshRecord(prev, r, now)
    out.set(r.nodeId, next); changes.push(...ch)
  }
  if (complete) {
    for (const prev of previous) {
      if (seen.has(prev.nodeId) || prev.state === 'deleted') continue
      const missingRuns = (prev.missingRuns ?? 0) + 1
      const missingSince = prev.missingSince ?? now
      const probe = probes[prev.nodeId]
      let next = { ...prev, missingRuns, missingSince }
      if (probe && probe.status === 200 && probe.ownerLogin && probe.ownerLogin.toLowerCase() !== org.toLowerCase()) {
        next = { ...next, state: 'inaccessible', reason: 'transferred_out' }
        if (prev.state !== 'inaccessible') changes.push({ type: 'inaccessible', nodeId: prev.nodeId, reason: 'transferred_out' })
      } else if (probe && probe.status === 200) {
        next = { ...next, state: 'inaccessible', reason: 'not_listed' }
        if (prev.state !== 'inaccessible') changes.push({ type: 'inaccessible', nodeId: prev.nodeId, reason: 'not_listed' })
      } else if (missingRuns >= thresholds.deletedAfterMissingRuns && now - missingSince >= thresholds.deletedAfterMissingMs) {
        // 404 אינו מבחין בין מחיקה לבין אובדן הרשאה; רק אחרי כמה ריצות רצופות ויממה נחשב "נמחק".
        next = { ...next, state: 'deleted', reason: 'not_found_repeatedly' }
        changes.push({ type: 'deleted', nodeId: prev.nodeId, reason: 'not_found_repeatedly' })
      } else {
        next = { ...next, state: 'inaccessible', reason: 'not_found' }
        if (prev.state !== 'inaccessible') changes.push({ type: 'inaccessible', nodeId: prev.nodeId, reason: 'not_found' })
      }
      out.set(prev.nodeId, next)
    }
  }
  return { records: [...out.values()], changes }
}

/**
 * החלת אירוע repository (webhook) על רשומה. rec יכול להיות null (מאגר שלא נראה עדיין).
 * @returns {{record: object|null, change: object|null}}
 */
export function applyRepositoryEvent(rec, action, repo, { now, org, changes: ch = {} }) {
  const base = rec ?? fromNormalized(repo, now)
  const next = { ...base, lastSeenAt: now, id: repo.id ?? base.id, private: repo.private, fork: repo.fork }
  const nameFrom = ch.repository?.name?.from
  let change = null
  switch (action) {
    case 'created':
      change = rec ? null : { type: 'new', nodeId: repo.nodeId, fullName: repo.fullName }
      break
    case 'renamed':
      if (base.fullName !== repo.fullName) {
        next.previousNames = [...new Set([...(base.previousNames ?? []), base.fullName, ...(nameFrom ? [`${repo.ownerLogin}/${nameFrom}`] : [])])]
        next.fullName = repo.fullName; next.name = repo.name
        change = { type: 'renamed', nodeId: repo.nodeId, from: base.fullName, to: repo.fullName }
      }
      break
    case 'archived': next.archived = true; next.state = 'archived'; change = { type: 'archived', nodeId: repo.nodeId }; break
    case 'unarchived': next.archived = false; next.state = 'active'; next.needsSweep = true; change = { type: 'unarchived', nodeId: repo.nodeId }; break
    case 'deleted': next.state = 'deleted'; next.reason = 'webhook_deleted'; change = { type: 'deleted', nodeId: repo.nodeId, reason: 'webhook_deleted' }; break
    case 'transferred':
      if (repo.ownerLogin.toLowerCase() !== org.toLowerCase()) { next.state = 'inaccessible'; next.reason = 'transferred_out'; change = { type: 'inaccessible', nodeId: repo.nodeId, reason: 'transferred_out' } }
      else { next.state = repo.archived ? 'archived' : 'active'; next.reason = null; next.needsSweep = true; next.fullName = repo.fullName; next.name = repo.name; change = { type: 'new', nodeId: repo.nodeId, fullName: repo.fullName, transferredIn: true } }
      break
    case 'privatized': case 'publicized':
      change = { type: 'visibility_changed', nodeId: repo.nodeId, private: repo.private }
      break
    default: break
  }
  return { record: next, change }
}

/**
 * מדיניות הכללה של מאגר לפריטים חדשים. מחזיר {include, reason}.
 * - deleted / inaccessible: לא. archived: לא לפריטים חדשים (קיימים נשארים ומדווחים).
 * - deny גובר; אם allow לא ריק, רק מה שבו.
 * - החרגה מתועדת במדיניות המאגרים (repoPolicy.js): include=false, reason='excluded_by_policy', policyReason=הנימוק.
 * - fork אינו סיבה להחרגה (TASK-phase7 §15): מאגר fork נכלל כמו כל מאגר.
 */
export function repoDecision(rec, cfg) {
  if (!rec) return { include: false, reason: 'repo_unknown' }
  if (rec.state === 'deleted') return { include: false, reason: 'repo_deleted' }
  if (rec.state === 'inaccessible') return { include: false, reason: 'repo_inaccessible' }
  const names = [rec.name, rec.fullName].filter(Boolean).map((s) => s.toLowerCase())
  if (names.some((n) => cfg.reposDeny.has(n))) return { include: false, reason: 'repo_denied' }
  const rule = ruleFor(cfg.repoPolicy, rec)
  if (rule?.mode === 'exclude') return { include: false, reason: 'excluded_by_policy', policyReason: rule.reason }
  if (cfg.reposAllow.size && !names.some((n) => cfg.reposAllow.has(n))) return { include: false, reason: 'repo_not_in_allowlist' }
  if (rec.state === 'archived' || rec.archived) return { include: false, reason: 'repo_archived' }
  return { include: true, reason: 'ok' }
}

/** התראות על שינויי מאגר: פריטים שנעלמו יחד עם מאגר שנמחק/לא נגיש. */
export function repoChangeAlerts(changes, trackedCountByRepo, cfg) {
  const alerts = []
  for (const c of changes) {
    if (c.type !== 'deleted' && c.type !== 'inaccessible') continue
    const n = trackedCountByRepo[c.nodeId] ?? 0
    if (n > cfg.alerts.vanishedItems) alerts.push({ code: 'items_vanished', nodeId: c.nodeId, items: n, he: `מאגר ${c.type === 'deleted' ? 'נמחק' : 'לא נגיש'} ויש בו ${n} פריטים בלוחות` })
  }
  return alerts
}
