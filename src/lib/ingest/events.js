/**
 * webhook → מעטפה מצומצמת (reduceWebhook, טהור) → החלה על המצב (applyEnvelope). וגם ingestItem, הלב המשותף ל-webhook,
 * ל-sweep ול-reconcile: פריט אחד → החלטה → רשומה + פעולות.
 *
 * אירועים נתמכים: issues (opened, reopened, transferred, closed, deleted, edited, תוויות, הקצאה), pull_request (opened, reopened,
 * closed, ready_for_review, converted_to_draft, תוויות, הקצאה), repository (created, renamed, archived, unarchived, deleted,
 * transferred, privatized, publicized), installation (created, deleted, suspend, unsuspend, new_permissions_accepted),
 * installation_repositories (added, removed), projects_v2_item (deleted = מצבה: אדם הסיר פריט מהלוח; created = אדם החזיר אותו;
 * edited = אדם קבע Status / תחום / ממתין, ונזכור את זה ולא נדרוס).
 * תווית משפיעה על שדה "מקור" ועל רשימת התוויות המוחרגות. הקצאה ועריכה אינן כותבות דבר (הלוח מציג אותן בעצמו); הן עוברות באותו
 * נתיב כדי שפריט שאירוע ה-opened שלו אבד ייקלט.
 * repository.transferred נשלח רק לבעלים החדש: יציאה מהארגון מתגלה בגילוי המאגרים (discoverRepos), לא כאן.
 * אירועי רענון (pull_request: synchronize/review_requested/review_request_removed/edited, pull_request_review, check_suite,
 * workflow_run) לא משנים זהות או מצב: הם מרעננים את שדות ה-PR (CI, סקירה, התנגשויות, ממתין). אם אין reader, הרשומה מסומנת
 * signalsStale והרענון השעתי (reconcileOpenSets) משלים. check_suite/workflow_run של PR מ-fork מגיעים בלי מערך pull_requests
 * (מגבלת GitHub): הם מטופלים ברענון השעתי.
 *
 * זהות לפי node id של התוכן והמאגר. אירוע ישן (updated_at קטן ממה שנרשם) לא מחזיר אחורה. מסירה כפולה או לא-בסדר לא
 * יוצרת כפילות: הרשומה לפי nodeId, וה-op לפי opKey.
 */
import { projectForKind } from '../projects/projectConfig.js'
import { audit } from './audit.js'
import { mutateItem } from './itemState.js'
import { normalizeItem, normalizeRepo } from './items.js'
import { installationPermissionProblems } from './permissions.js'
import { makeOp, planItem } from './planner.js'
import { applyRepositoryEvent, repoDecision } from './repos.js'

export const SUPPORTED_EVENTS = Object.freeze({
  issues: ['opened', 'reopened', 'transferred', 'closed', 'deleted', 'edited', 'labeled', 'unlabeled', 'assigned', 'unassigned'],
  pull_request: ['opened', 'reopened', 'closed', 'ready_for_review', 'converted_to_draft', 'synchronize', 'review_requested', 'review_request_removed', 'edited', 'labeled', 'unlabeled', 'assigned', 'unassigned'],
  pull_request_review: ['submitted', 'dismissed', 'edited'],
  check_suite: ['completed'],
  workflow_run: ['completed'],
  repository: ['created', 'renamed', 'archived', 'unarchived', 'deleted', 'transferred', 'privatized', 'publicized'],
  installation: ['created', 'deleted', 'suspend', 'unsuspend', 'new_permissions_accepted'],
  installation_repositories: ['added', 'removed'],
  projects_v2_item: ['deleted', 'created', 'edited'],
})
/** שדות שאדם קובע בלוח והשירות זוכר. ב-PR השדה "ממתין" נגזר מהאותות של GitHub ולכן נשאר של השירות. */
const HUMAN_FIELDS = Object.freeze({ issue: ['status', 'area', 'waiting'], pr: ['status', 'area'] })
const DAY = 24 * 3600 * 1000
const REFRESH_PR_ACTIONS = new Set(['synchronize', 'review_requested', 'review_request_removed', 'edited'])

const shortRepos = (xs) => (xs ?? []).map((r) => ({ nodeId: r.node_id, id: r.id ?? null, name: r.name, fullName: r.full_name, private: Boolean(r.private) }))

/** @returns {object} מעטפה, או {ignored:true, reason}, או {invalid:true, reason} */
export function reduceWebhook(event, payload) {
  if (event === 'ping') return { ignored: true, reason: 'ping' }
  const actions = SUPPORTED_EVENTS[event]
  if (!actions) return { ignored: true, reason: 'unsupported_event' }
  const action = payload?.action
  if (!actions.includes(action)) return { ignored: true, reason: 'unsupported_action' }
  const sender = payload.sender ? { login: payload.sender.login ?? null, type: payload.sender.type ?? null } : null
  const env = { event, action, sender }
  try {
    if (event === 'issues') {
      if (payload.issue?.pull_request) return { ignored: true, reason: 'pr_in_issues_event' }
      env.item = normalizeItem('issue', payload.issue, payload.repository)
      env.repo = normalizeRepo(payload.repository)
      if (action === 'transferred') {
        const ni = payload.changes?.new_issue
        const nr = payload.changes?.new_repository
        if (!ni || !nr) return { invalid: true, reason: 'transfer_without_new_issue' }
        env.transfer = { newItem: normalizeItem('issue', ni, nr), newRepo: normalizeRepo(nr) }
      }
    } else if (event === 'pull_request' && REFRESH_PR_ACTIONS.has(action)) {
      env.repo = normalizeRepo(payload.repository ?? payload.pull_request.base.repo)
      env.refresh = [{ number: payload.pull_request.number, nodeId: payload.pull_request.node_id ?? null }]
    } else if (event === 'pull_request_review') {
      env.repo = normalizeRepo(payload.repository)
      env.refresh = [{ number: payload.pull_request?.number, nodeId: payload.pull_request?.node_id ?? null }]
    } else if (event === 'check_suite' || event === 'workflow_run') {
      env.repo = normalizeRepo(payload.repository)
      const prs = (event === 'check_suite' ? payload.check_suite : payload.workflow_run)?.pull_requests ?? []
      env.refresh = prs.filter((p) => Number.isInteger(p?.number)).map((p) => ({ number: p.number, nodeId: null }))
      if (!env.refresh.length) return { ignored: true, reason: 'no_pull_request_in_checks_event' }
    } else if (event === 'pull_request') {
      env.item = normalizeItem('pr', payload.pull_request, payload.repository ?? payload.pull_request?.base?.repo)
      env.repo = normalizeRepo(payload.repository ?? payload.pull_request.base.repo)
    } else if (event === 'repository') {
      env.repo = normalizeRepo(payload.repository)
      env.changes = payload.changes ?? {}
    } else if (event === 'installation_repositories') {
      env.reposAdded = shortRepos(payload.repositories_added)
      env.reposRemoved = shortRepos(payload.repositories_removed)
    } else if (event === 'installation') {
      const i = payload.installation
      env.installation = { account: i.account?.login ?? null, permissions: { ...(i.permissions ?? {}) }, repositorySelection: i.repository_selection ?? null }
      env.reposAdded = action === 'created' ? shortRepos(payload.repositories) : []
      env.reposRemoved = []
    } else if (event === 'projects_v2_item') {
      // כל כתיבה שלנו מחזירה אירוע created/edited מהבוט של ה-App: נדחה כאן, לפני התיבה.
      if (action !== 'deleted' && sender?.type === 'Bot') return { ignored: true, reason: 'board_edit_by_bot' }
      const p = payload.projects_v2_item ?? {}
      env.projectItem = { itemNodeId: p.node_id ?? null, projectNodeId: p.project_node_id ?? null, contentNodeId: p.content_node_id ?? null, contentType: p.content_type ?? null }
      if (action === 'edited') {
        const c = payload.changes?.field_value
        if (c?.field_type !== 'single_select') return { ignored: true, reason: 'board_field_not_tracked' }
        env.fieldChange = { fieldNodeId: c.field_node_id ?? null, fieldName: c.field_name ?? null, known: c.to !== undefined, optionName: c.to?.name ?? null }
      }
    }
  } catch (e) { return { invalid: true, reason: String(e.message).slice(0, 200) } }
  return env
}

/** מוודא שהמאגר ברישום (רושם מאגר שלא נראה: אירוע created אבד), ומעדכן שם אם השתנה. */
export async function ensureRepo(ctx, repo) {
  const cur = await ctx.store.getRepo(repo.nodeId)
  if (!cur) {
    const { record } = applyRepositoryEvent(null, 'created', repo, { now: ctx.now, org: ctx.cfg.org })
    await ctx.store.putRepo(record)
    await audit(ctx.store, ctx.now, { event: 'repo', decision: 'registered_from_event', repo: repo.fullName, nodeId: repo.nodeId })
    return record
  }
  if (cur.fullName !== repo.fullName) {
    const { record } = applyRepositoryEvent(cur, 'renamed', repo, { now: ctx.now, org: ctx.cfg.org })
    await ctx.store.putRepo(record)
    await audit(ctx.store, ctx.now, { event: 'repo', decision: 'renamed', from: cur.fullName, to: repo.fullName })
    return record
  }
  return cur
}

/**
 * פריט אחד: מתכנן, שומר רשומה ומוסיף פעולות. ctx = { store, cfg, projectsCfg, now, sink }.
 * סדר: קודם ה-ops (אידמפוטנטי לפי opKey), אחר כך הרשומה; קריסה ביניהם = ריצה חוזרת מניבה אותו opKey (duplicate).
 */
export async function ingestItem(item, ctx, { repoRec = null, copyFields = null, enrichment = {}, source = 'event' } = {}) {
  const { store, cfg, projectsCfg, now } = ctx
  const projectKey = projectForKind(projectsCfg, item.kind).key
  const repo = repoRec ?? (await store.getRepo(item.repoNodeId))
  const tombstone = await store.getTombstone(projectKey, item.nodeId, now)
  const canCheckProgress = item.kind === 'issue' && item.state === 'open' && ctx.issueProgress &&
    !tombstone && repoDecision(repo, cfg).include
  let progressRead = false
  let plan
  for (let i = 0; i < 5; i++) {
    const tracked = await store.getItem(projectKey, item.nodeId)
    if (tracked?.transferredTo) { plan = { action: 'noop', reason: 'superseded_by_transfer', ops: [], record: null }; break }
    // The planner only uses progress on tracked board items whose status it owns.
    if (canCheckProgress && !progressRead && tracked?.phase === 'added' && tracked.statusBy !== 'human' &&
        (Date.parse(item.updatedAt) || now) >= (tracked.lastEventAt ?? 0)) {
      progressRead = true
      try {
        const progress = await ctx.issueProgress(repo, item)
        if (progress) enrichment = { ...enrichment, issueProgress: progress }
      } catch (err) {
        if (err.code === 'RATE_LIMITED') throw err
        await audit(store, now, { event: 'item', decision: 'progress_read_failed', nodeId: item.nodeId })
      }
    }
    plan = planItem({ item, tracked, repoRec: repo, projectsCfg, cfg, now, tombstone, enrichment, copyFields })
    if (tracked && copyFields && plan.action !== 'add' && !tracked.transferredFrom) plan = copyIntoTracked({ plan, tracked, item, copyFields, projectsCfg })
    if (!plan.record) break
    await ctx.sink.push(plan.ops)
    if (await store.putItem(plan.record, { expectV: tracked?.v ?? 0 })) break
    plan = null // התנגשות גרסה: מנסים שוב
  }
  if (!plan) { const e = new Error('item record conflict'); e.code = 'ITEM_CONFLICT'; throw e }
  if (!plan.record && plan.ops.length) await ctx.sink.push(plan.ops)
  await audit(store, now, { event: 'item', source, decision: plan.action, reason: plan.reason, item: item.key, kind: item.kind, nodeId: item.nodeId, itemSource: item.source, ops: plan.ops.length })
  return plan
}

/** העברת issue: הפריט החדש כבר רשום (opened הקדים): מעתיקים שדות מהישן ומסמנים קשר. */
function copyIntoTracked({ plan, tracked, item, copyFields, projectsCfg }) {
  const project = projectForKind(projectsCfg, item.kind)
  const have = tracked.fields ?? {}
  const delta = {}
  for (const k of ['status', 'area', 'waiting']) if (copyFields[k] && JSON.stringify(copyFields[k]) !== JSON.stringify(have[k])) delta[k] = copyFields[k]
  const base = plan.record ?? tracked
  const record = { ...base, fields: { ...(base.fields ?? have), ...delta }, transferredFrom: copyFields.__from ?? 'unknown' }
  const type = tracked.phase === 'added' ? 'set_fields' : 'add_item'
  const ops = [...plan.ops]
  if (Object.keys(delta).length) ops.push(makeOp({ type, project, item, fields: type === 'add_item' ? record.fields : delta, reason: 'transfer_copy' }))
  return { action: ops.length ? 'update' : 'noop', reason: 'transfer_copy', ops, record }
}

/** מאגרים שהותקנה עליהם האפליקציה: רישום מאגר חדש, או החזרת מאגר שסומן לא נגיש. */
async function registerInstalledRepos(list, { store, now }) {
  for (const r of list) {
    const cur = await store.getRepo(r.nodeId)
    if (!cur) await store.putRepo({ nodeId: r.nodeId, id: r.id, name: r.name, fullName: r.fullName, previousNames: [], private: r.private, fork: false, archived: false, state: 'active', reason: null, firstSeenAt: now, lastSeenAt: now, missingRuns: 0, missingSince: null, needsSweep: true })
    else if (cur.state === 'inaccessible') await store.putRepo({ ...cur, state: cur.archived ? 'archived' : 'active', reason: null, needsSweep: true })
  }
}

export async function applyEnvelope(env, ctx) {
  const { store, cfg, now } = ctx
  const out = (outcome, reason, extra = {}) => ({ outcome, reason, ...extra })

  if (env.refresh) return refreshPrs(env, ctx)

  if (env.event === 'issues' || env.event === 'pull_request') {
    const repoRec = await ensureRepo(ctx, env.repo)
    if (env.action === 'transferred') return handleTransfer(env, ctx)
    if (env.action === 'deleted') {
      const projectKey = projectForKind(ctx.projectsCfg, env.item.kind).key
      const rec = await mutateItem(store, projectKey, env.item.nodeId, (cur) => (cur ? { ...cur, phase: 'deleted' } : null))
      await audit(store, now, { event: 'item', decision: rec ? 'marked_deleted' : 'unknown_deleted', item: env.item.key, nodeId: env.item.nodeId })
      return out('applied', rec ? 'marked_deleted' : 'not_tracked')
    }
    let item = env.item
    if (ctx.github && ctx.canonicalize) { // מצב אמיתי מ-GitHub גובר על ה-payload (מסירה לא-בסדר)
      const live = await ctx.github.getItem(repoRec, item.kind, item.number)
      if (!live || live.nodeId !== item.nodeId) return out('ignored', 'item_gone_or_replaced')
      item = live
    }
    if (env.event === 'pull_request' && ctx.issueProgress && ctx.github?.hasSignals) {
      try {
        const sig = await ctx.github.getPrSignals(repoRec, item.number)
        if (sig?.nodeId === item.nodeId) await refreshLinkedIssueProgress(sig.signals, ctx)
      } catch (err) { if (err.code === 'RATE_LIMITED') throw err }
    }
    const plan = await ingestItem(item, ctx, { repoRec, source: `webhook:${env.event}.${env.action}` })
    if (env.event === 'issues' && env.action === 'opened' && ctx.canonicalize && ctx.incomingIssue &&
        plan.record && plan.action !== 'skip' && repoDecision(repoRec, cfg).include && !cfg.dryRun) {
      await ctx.incomingIssue(item, repoRec)
    }
    return out('applied', plan.reason, { action: plan.action, ops: plan.ops.length })
  }

  if (env.event === 'repository') {
    const cur = await store.getRepo(env.repo.nodeId)
    const { record, change } = applyRepositoryEvent(cur, env.action, env.repo, { now, org: cfg.org, changes: env.changes })
    await store.putRepo(record)
    let alert = null
    if (change && (change.type === 'deleted' || change.type === 'inaccessible')) {
      const n = (await Promise.all(['issues', 'pullRequests'].map((k) => store.listItems(k)))).flat().filter((i) => i.repoNodeId === env.repo.nodeId).length
      if (n > cfg.alerts.vanishedItems) alert = { code: 'items_vanished', items: n }
    }
    await audit(store, now, { event: 'repo', decision: change?.type ?? 'no_change', action: env.action, repo: env.repo.fullName, nodeId: env.repo.nodeId, alert })
    return out('applied', change?.type ?? 'no_change', { change, alert })
  }

  if (env.event === 'installation') {
    if (String(env.installation.account ?? '').toLowerCase() !== cfg.org.toLowerCase()) return out('ignored', 'foreign_installation')
    const status = env.action === 'deleted' ? 'deleted' : env.action === 'suspend' ? 'suspended' : 'active'
    // השעיה או הסרה אינן "מאגרים שנעלמו": לא משנים רישום ופריטים, רק מתריעים. החזרה מושלמת ב-reconcile.
    await store.putState('installation', { status, at: now, repositorySelection: env.installation.repositorySelection, permissionProblems: status === 'active' ? installationPermissionProblems(env.installation.permissions, { needWrite: cfg.writesAllowed }) : [] })
    await registerInstalledRepos(env.reposAdded, ctx)
    await audit(store, now, { event: 'installation', decision: status, action: env.action, added: env.reposAdded.length })
    return out('applied', `installation_${status}`)
  }

  if (env.event === 'installation_repositories') {
    await registerInstalledRepos(env.reposAdded, ctx)
    for (const r of env.reposRemoved) {
      const cur = await store.getRepo(r.nodeId)
      if (cur) await store.putRepo({ ...cur, state: 'inaccessible', reason: 'installation_removed' })
    }
    await audit(store, now, { event: 'repo', decision: 'installation_repositories', added: env.reposAdded.length, removed: env.reposRemoved.length })
    return out('applied', 'installation_repositories')
  }

  if (env.event === 'projects_v2_item') {
    const { contentNodeId, itemNodeId } = env.projectItem
    if (!contentNodeId) return out('ignored', 'no_content_id')
    const kind = contentNodeId.startsWith('PR_') ? 'pr' : contentNodeId.startsWith('I_') ? 'issue' : null
    if (!kind) return out('ignored', 'content_not_issue_or_pr')
    const project = projectForKind(ctx.projectsCfg, kind)
    const projectKey = project.key
    const tracked = await store.getItem(projectKey, contentNodeId)
    const projectId = project.id ?? (ctx.getRegistry ? (await ctx.getRegistry()).projectId(projectKey) : null)
    if (projectId ? env.projectItem.projectNodeId !== projectId : !itemNodeId || tracked?.projectItemId !== itemNodeId) return out('ignored', 'project_id_mismatch')
    if (env.action === 'created') { // אדם החזיר פריט שהוסר: מבטלים את המצבה. מזהה הפריט בלוח חדש, והלוח כבר אומת לפי projectId.
      if (!projectId || tracked?.phase !== 'removed_by_human') return out('ignored', 'not_removed_before')
      await store.putTombstone(projectKey, contentNodeId, { until: now, by: null, at: now })
      await mutateItem(store, projectKey, contentNodeId, (cur) => (cur ? { ...cur, phase: 'added', projectItemId: itemNodeId } : null))
      await audit(store, now, { event: 'item', decision: 'tombstone_lifted', nodeId: contentNodeId })
      return out('applied', 'tombstone_lifted')
    }
    if (tracked && tracked.projectItemId && itemNodeId && tracked.projectItemId !== itemNodeId) return out('ignored', 'item_id_mismatch')
    if (env.action === 'edited') return rememberBoardEdit({ env, ctx, kind, project, tracked, out })
    await store.putTombstone(projectKey, contentNodeId, { until: now + cfg.policy.tombstoneDays * DAY, by: env.sender?.login ?? null, at: now })
    if (tracked) await mutateItem(store, projectKey, contentNodeId, (cur) => (cur ? { ...cur, phase: 'removed_by_human' } : null))
    await audit(store, now, { event: 'item', decision: 'tombstone', nodeId: contentNodeId, actorKind: env.sender?.type === 'Bot' ? 'automation' : 'human' })
    return out('applied', 'tombstone')
  }
  return out('ignored', 'unsupported')
}

// Only refs returned by the live GitHub reader, in repositories included
// by the existing ingest policy, can cause an issue status re-evaluation.
async function refreshLinkedIssueProgress(signals, ctx) {
  if (!signals?.linkedIssues) return
  const repos = await ctx.store.listRepos()
  for (const ref of signals.linkedIssues.split(', ').slice(0, 10)) {
    const parsed = /^([A-Za-z0-9._-]+)#([1-9]\d*)$/.exec(ref)
    if (!parsed) continue
    const repo = repos.find((r) => r.name.toLowerCase() === parsed[1].toLowerCase() && repoDecision(r, ctx.cfg).include)
    if (!repo) continue
    const issue = await ctx.github.getItem(repo, 'issue', Number(parsed[2]))
    if (issue && issue.state === 'open') await ingestItem(issue, ctx, { repoRec: repo, source: 'webhook:linked-pr' })
  }
}

/** אדם שינה שדה בלוח: שומרים את הערך ברשומה (Status גם מסומן statusBy=human), כדי שפתיחה מחדש לא תדרוס אותו והעברת issue תעתיק אותו. */
async function rememberBoardEdit({ env, ctx, kind, project, tracked, out }) {
  const { store, now } = ctx
  if (!tracked) return out('ignored', 'not_tracked')
  const c = env.fieldChange
  const key = HUMAN_FIELDS[kind].find((k) => project.fields[k]?.name === c.fieldName)
  if (!key) return out('ignored', 'board_field_not_tracked')
  await mutateItem(store, project.key, tracked.nodeId, (cur) => {
    if (!cur) return null
    const fields = { ...(cur.fields ?? {}) }
    if (c.known) { if (c.optionName) fields[key] = { optionName: c.optionName }; else delete fields[key] }
    return { ...cur, fields, ...(key === 'status' ? { statusBy: 'human' } : {}) }
  })
  await audit(store, now, { event: 'item', decision: 'board_edit_by_human', nodeId: tracked.nodeId, field: key })
  return out('applied', 'board_edit_by_human')
}

/**
 * רענון שדות PR מאירוע. עם reader: מביאים פריט ואותות טריים ומריצים ingestItem (אידמפוטנטי; כתיבה רק על שינוי). בלי reader או כשהשליפה
 * נכשלת: הרשומה מסומנת signalsStale והרענון השעתי משלים. PR שאינו במעקב: לא נוצר מכאן (opened/reconcile אחראים).
 */
async function refreshPrs(env, ctx) {
  const { store, now } = ctx
  const repoRec = await ensureRepo(ctx, env.repo)
  const projectKey = projectForKind(ctx.projectsCfg, 'pr').key
  let refreshed = 0; let stale = 0; let untracked = 0
  for (const ref of env.refresh) {
    const tracked = (await store.findItemsByRepoNumber(env.repo.nodeId, ref.number)).find((t) => t.projectKey === projectKey && t.kind === 'pr')
    if (!tracked) { untracked += 1; continue }
    if (ctx.github?.hasSignals) {
      try {
        const [item, sig] = await Promise.all([ctx.github.getItem(repoRec, 'pr', ref.number), ctx.github.getPrSignals(repoRec, ref.number)])
        if (item && sig && item.nodeId === tracked.nodeId) { await ingestItem(item, ctx, { repoRec, source: `webhook:${env.event}.${env.action}`, enrichment: sig.signals }); if (ctx.issueProgress) await refreshLinkedIssueProgress(sig.signals, ctx); refreshed += 1; continue }
      } catch (err) { if (err.code === 'RATE_LIMITED') throw err }
    }
    await mutateItem(store, projectKey, tracked.nodeId, (cur) => (cur ? { ...cur, signalsStale: true } : null))
    stale += 1
  }
  await audit(store, now, { event: 'item', decision: 'refresh', action: `${env.event}.${env.action}`, refreshed, stale, untracked, repo: env.repo.fullName })
  return { outcome: 'applied', reason: 'refresh', refreshed, stale, untracked }
}

/** env = { item: {nodeId, key}, transfer: {newItem, newRepo} }: מ-webhook, או מ-reconcile שגילה העברה שה-webhook שלה אבד. */
export async function handleTransfer(env, ctx) {
  const { store, now } = ctx
  const { newItem, newRepo } = env.transfer
  const oldProject = projectForKind(ctx.projectsCfg, 'issue').key
  const oldRec = await store.getItem(oldProject, env.item.nodeId)
  await store.putLineage({ fromNodeId: env.item.nodeId, toNodeId: newItem.nodeId, fromKey: env.item.key, toKey: newItem.key, at: now })
  if (oldRec) await mutateItem(store, oldProject, env.item.nodeId, (cur) => (cur ? { ...cur, transferredTo: newItem.nodeId } : null))
  const newRepoRec = await ensureRepo(ctx, newRepo)
  const copy = oldRec?.fields ? { ...oldRec.fields, __from: env.item.nodeId } : { __from: env.item.nodeId }
  const plan = await ingestItem(newItem, ctx, { repoRec: newRepoRec, copyFields: copy, source: 'webhook:issues.transferred' })
  await audit(ctx.store, now, { event: 'transfer', decision: plan.action, from: env.item.key, to: newItem.key, oldWasTracked: Boolean(oldRec) })
  return { outcome: 'applied', reason: 'transferred', action: plan.action, ops: plan.ops.length }
}
