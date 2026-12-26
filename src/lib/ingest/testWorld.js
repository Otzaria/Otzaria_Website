/** עולם GitHub מדומה לבדיקות (REST + GraphQL לקריאה בלבד). לא מיובא מקוד ייצור. */
import { PR_SIGNALS_ONE_QUERY } from './prSignals.js'

export const PAGE = 2
/** transport מזויף שמגיש REST של GitHub בעימוד של 2 לעמוד, ורושם כל בקשה. */
export function fakeTransport(world) {
  const log = []
  const link = (path, page, total) => (page * PAGE < total ? { link: `<https://api.github.com${path.replace(/([?&])page=\d+/, `$1page=${page + 1}`)}>; rel="next"` } : {})
  const respond = (path, list) => {
    const page = Number(/[?&]page=(\d+)/.exec(path)?.[1] ?? 1)
    return { status: 200, headers: { ...link(path, page, list.length), 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': String(world.remaining ?? 4000), 'x-ratelimit-reset': '1' }, body: list.slice((page - 1) * PAGE, page * PAGE) }
  }
  return {
    log,
    async get(path) {
      log.push(path)
      if (world.fail?.(path)) return world.fail(path)
      let m
      if (path.startsWith('/orgs/Otzaria/repos')) return respond(path, world.repos)
      if ((m = /^\/repositories\/(\d+)/.exec(path))) { const r = world.gone?.[m[1]]; return r ?? { status: 404, headers: {}, body: { message: 'Not Found' } } }
      if ((m = /^\/repos\/Otzaria\/([^/]+)\/(issues|pulls)\/(\d+)$/.exec(path))) {
        const moved = m[2] === 'issues' ? world.moved?.[`${m[1]}/${m[3]}`] : null // issue שהועבר: הלקוח עוקב אחרי ההפניה ומקבל את החדש
        if (moved) return { status: 200, headers: {}, body: moved }
        const it = (world.items[m[1]] ?? []).find((x) => x.number === Number(m[3]) && (m[2] === 'pulls') === Boolean(x.base))
        return it ? { status: 200, headers: {}, body: it } : { status: 404, headers: {}, body: null }
      }
      if ((m = /^\/repos\/Otzaria\/([^/]+)\/(issues|pulls)\?(.*)$/.exec(path))) {
        if (world.noIssues?.includes(m[1]) && m[2] === 'issues') return { status: 410, headers: {}, body: { message: 'disabled' } }
        const q = new URLSearchParams(m[3]); const state = q.get('state')
        let list = (world.items[m[1]] ?? []).filter((x) => (m[2] === 'pulls') === Boolean(x.base))
        if (m[2] === 'issues') list = [...list, ...(world.prAsIssues?.[m[1]] ?? [])]
        list = list.filter((x) => state === 'all' || x.state === state)
        if (state !== 'open') list = [...list].sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
        if (q.get('since') && m[2] === 'issues') list = list.filter((x) => Date.parse(x.updated_at) >= Date.parse(q.get('since')))
        return respond(path, list)
      }
      return { status: 404, headers: {}, body: null }
    },
  }
}

/** צומת PR של GraphQL (בצורת PR_SIGNALS_QUERY) עם ברירות מחדל של PR מוכן למיזוג. */
export const gqlNode = (p, over = {}) => ({
  id: p.node_id, number: p.number, isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: 'APPROVED', updatedAt: p.updated_at,
  author: { login: p.user?.login ?? null }, reviewRequests: { nodes: [] },
  latestReviews: { nodes: [{ state: 'APPROVED', authorAssociation: 'MEMBER', author: { login: 'maint' } }] },
  commits: { nodes: [{ commit: { oid: 'abc', statusCheckRollup: { state: 'SUCCESS', contexts: { totalCount: 2 } } } }] },
  closingIssuesReferences: { nodes: [] }, baseRef: { name: 'dev', branchProtectionRule: { requiresApprovingReviews: true, requiresStatusChecks: true } }, ...over,
})

/** transport של GraphQL מדומה. world.signals = { <repoName>: [node,...] }, עימוד של 2. */
export function fakeGraphql(world) {
  const log = []
  return {
    log,
    async query(doc, vars) {
      log.push({ doc: doc.slice(0, 40), vars })
      if (world.gqlFail) { const f = world.gqlFail(vars); if (f) return f }
      const nodes = world.signals?.[vars.name]
      const ok = (data) => ({ status: 200, headers: { 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '4900' }, body: { data: { rateLimit: { cost: 1, remaining: world.gqlRemaining ?? 4900 }, ...data } } })
      if (!nodes) return ok({ repository: null })
      if (doc === PR_SIGNALS_ONE_QUERY) return ok({ repository: { pullRequest: nodes.find((n) => n.number === vars.number) ?? null } })
      const start = vars.after ? Number(vars.after) : 0
      const page = nodes.slice(start, start + PAGE)
      const end = start + PAGE
      return ok({ repository: { pullRequests: { pageInfo: { hasNextPage: end < nodes.length, endCursor: String(end) }, nodes: page } } })
    },
  }
}
