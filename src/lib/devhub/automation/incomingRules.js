// Called only for a verified, canonical issues.opened event. Never applies rules
// to the existing backlog, and never trusts permissions or fields from a webhook.
import { isAutomationFeatureEnabled } from './flags.js'
import { isKilled } from './loopGuard.js'
import { activeRules, applyRules, listRules } from './rulesRunner.js'
import { canManageRule, matchesRule, validateRule } from './rules.js'
import { createIdempotentRunner } from './idempotent.js'

export async function processIncomingIssue({ item, repo, store, env, queues, loadState, authorizeRule, permission, runAction, logger }) {
  if (!isAutomationFeatureEnabled('RULES', env) || (await isKilled({ env, store })).killed) return { outcome: 'disabled' }
  if (item.kind !== 'issue' || item.state !== 'open' || !repo || repo.archived || repo.fork ||
      !item.nodeId || !Number.isFinite(Date.parse(item.createdAt))) return { outcome: 'ignored' }
  const candidates = activeRules(await listRules(store)).filter((r) =>
    r.enabled && Number.isSafeInteger(r.authorizedGithubId) && r.authorizedGithubId > 0 &&
    Number.isFinite(Date.parse(r.enabledAt)) && Date.parse(item.createdAt) >= Date.parse(r.enabledAt) &&
    (!r.conditions.repos.length || r.conditions.repos.some((name) => name.toLowerCase() === repo.name.toLowerCase())))
  if (!candidates.length) return { outcome: 'no-rules' }
  const state = await loadState(repo.name, item.number)
  if (!state || state.issueId !== item.nodeId || state.state !== 'OPEN' ||
      state.repo?.toLowerCase() !== repo.name.toLowerCase() || state.repoOwner?.toLowerCase() !== 'otzaria') return { outcome: 'stale' }
  const current = {
    ...item, repo: repo.name, key: repo.name + '#' + item.number, state: 'open',
    labels: state.labels, assignees: state.assignees, issueType: state.issueType, area: state.area,
    areaSource: state.area ? 'project' : null, priority: state.priority, status: state.status,
  }
  const rules = [], actors = new Map(), assignees = {}
  for (const rule of candidates) {
    if (!validateRule(rule, { queues }).ok || !matchesRule(rule, current)) continue
    const actor = await authorizeRule(rule, repo.name)
    if (!actor || !canManageRule(actor, rule).ok) continue
    rules.push(rule)
    actors.set(rule.id, actor)
    for (const action of rule.actions) {
      if (action.type === 'assign') assignees[action.login] = { permission: await permission(repo.name, action.login) }
    }
  }
  if (!rules.length) return { outcome: 'no-authorized-rules' }
  // A redelivered opened event must not reassign an issue that a human later
  // unassigned. Store the receipt across worker restarts.
  const runner = createIdempotentRunner({ store, ns: 'incoming-rules', ttlMs: 30 * 86400_000 })
  const execute = await runner.run(item.nodeId, item.nodeId, async () => {
    const result = await applyRules({ store, env, queues, logger, runAction: runAction && (async (body, ruleIds) => {
      // Re-read version and permission immediately before each operation.
      for (const id of ruleIds) {
        const saved = await store.get('rules', id)
        const rule = rules.find((r) => r.id === id)
        if (!saved || saved.version !== rule?.version || (await isKilled({ env, store })).killed ||
            !canManageRule(await authorizeRule(rule, repo.name), rule).ok) return { status: 403, body: { ok: false, error: 'rule_changed' } }
      }
      return runAction(body, actors.get(ruleIds[0]), item.nodeId)
    }) }, { rules, items: [current], ctx: { queues, assignees }, mode: 'incoming' })
    return { outcome: result.outcome, results: result.results || [] }
  })
  return { outcome: execute.result?.outcome ?? execute.state }
}
