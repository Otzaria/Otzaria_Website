// Internal worker adapter: only stored, verified rule approvers can authorize
// mutations. The external webhook is authenticated by ingest before this runs.
// It cannot supply the actor, the action body or a session identity.
import User from '../../../models/User.js'
import catalogQueues from '../../../data/developers/routing-queues.json' with { type: 'json' }
import { hasAppReportsAccess, isAdmin } from '../../roles.js'
import { getGithubIdentity } from '../../githubLink.js'
import { botWriteConfigured, resolveDevhubActionEnv } from '../actionCredentials.js'
import { getDevhubGithubConfig } from '../flags.js'
import { getDevhubReadConfig } from '../readConfig.js'
import { invalidateDevhubCache } from '../github.js'
import { actionsWriteToken } from '../../devhubActions/flags.js'
import { createActionsGithub } from '../../devhubActions/github.js'
import { handleDevhubAction } from '../../devhubActions/handler.js'
import { createMongoIdempotencyStore } from '../../devhubActions/idempotency.js'
import { createMongoActionRateLimiter } from '../../devhubActions/rateLimit.js'
import { shouldInvalidateAfterAction } from '../../devhubActions/invalidation.js'
import { createMongoStore } from './store.js'
import { loadQueueConfig } from './queueStore.js'
import { processIncomingIssue } from './incomingRules.js'

export function createIncomingIssueProcessor({ db, env, fetch }) {
  if (!env.NEXTAUTH_URL || (!getDevhubReadConfig(env).token || (!botWriteConfigured(env) && !actionsWriteToken(env)))) return null
  const collection = (name) => async () => db.collection(name)
  const store = createMongoStore({ getCollection: collection('devhub_automation') })
  const idempotency = createMongoIdempotencyStore({ getCollection: collection('devhub_action_requests') })
  const rateLimit = createMongoActionRateLimiter({ getCollection: collection('devhub_action_rate') })
  const audit = { write: async (entry) => db.collection('devhub_action_audit').insertOne({ ...entry, at: new Date(entry.at) }) }
  return async (item, repo) => {
    const effectiveEnv = await resolveDevhubActionEnv(env)
    const token = getDevhubGithubConfig(effectiveEnv).token
    const writeToken = actionsWriteToken(effectiveEnv)
    if (!token || !writeToken) return null
    const github = createActionsGithub({ readToken: token, writeToken, fetchImpl: fetch })
    const authorizeRule = async (rule, repo) => {
      const user = await User.findOne({ githubId: rule.authorizedGithubId }).select('role roles githubId githubLogin').lean()
      if (!user || !hasAppReportsAccess(user) || getGithubIdentity(user)?.id !== rule.authorizedGithubId) return null
      const login = await github.loginForId(rule.authorizedGithubId)
      if (!login) return null
      const names = [...new Set([...rule.conditions.repos, repo])]
      const permissionByRepo = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await github.permission(name, login)])))
      return { login, siteAdmin: isAdmin(user), permissionByRepo, userId: String(user._id), githubId: rule.authorizedGithubId }
    }
    const { queues } = await loadQueueConfig(store, catalogQueues)
    return processIncomingIssue({
      item, repo, store, env: effectiveEnv, queues, loadState: github.loadIssueState, authorizeRule,
      permission: github.permission,
      runAction: async (body, actor, nodeId) => {
        const origin = new URL(env.NEXTAUTH_URL).origin
        const request = new Request(origin + '/api/developers/actions', { method: 'POST', headers: { origin, 'sec-fetch-site': 'same-origin' } })
        // Every operation uses the same authorization, rate limit, expected
        // value, fresh identity and mutation planner as a manual operation.
        const result = await handleDevhubAction({ request, body }, {
          env: effectiveEnv, actorKind: 'automation', github: { ...github, loadIssueState: async (...args) => {
            const state = await github.loadIssueState(...args)
            return state?.issueId === nodeId && state.state === 'OPEN' ? state : null
          } }, idempotency, rateLimit, audit,
          getSession: async () => ({ user: { id: actor.userId } }),
          loadUser: async () => User.findById(actor.userId).select('role roles').lean(),
          getIdentity: async () => {
            const user = await User.findById(actor.userId).select('githubId githubLogin').lean()
            const identity = getGithubIdentity(user)
            return identity?.id === actor.githubId ? identity : null
          },
        })
        if (shouldInvalidateAfterAction(result)) invalidateDevhubCache()
        return result
      },
    })
  }
}
