/**
 * שרת GraphQL מדומה לבדיקות של מרכז העבודה: מבין גם את השאילתה הרגילה (repository(owner:$owner,name:$name)) וגם את השאילתה
 * המאוגדת (alias: r0:repository(owner:$owner,name:$n0) ...), מכבד first והסמן (cursor = אינדקס התחלה כמחרוזת), ומתעד כל גישה
 * למאגר ב-requests. store[repo] = { issues: node[], prs: node[], fail?: {status|kind|...} }. לבדיקות בלבד.
 */
export function createFakeGraphql(store, { delayMs = 3 } = {}) {
  if (process.env.NODE_ENV === 'production') throw new Error('fakeGraphql is test-only and must not run in production')
  const requests = []
  const queries = []
  let inflight = 0
  let maxInflight = 0
  const re = /(?:(\w+):)?repository\(owner:\$(\w+),name:\$(\w+)\)/g

  async function handler(query, vars) {
    queries.push({ query, vars })
    inflight += 1
    maxInflight = Math.max(maxInflight, inflight)
    await new Promise((r) => setTimeout(r, delayMs))
    inflight -= 1
    const heads = [...query.matchAll(re)]
    const data = {}
    for (let i = 0; i < heads.length; i += 1) {
      const m = heads[i]
      const body = query.slice(m.index, heads[i + 1]?.index ?? query.length)
      const alias = m[1] || 'repository'
      const name = vars[m[3]]
      const repo = store[name]
      const isIssues = /issues\(first/.test(body)
      const cursorVar = /after:\$(\w+)/.exec(body)?.[1]
      const firstVar = /\(first:\$(\w+)/.exec(body)?.[1]
      const cursor = cursorVar ? vars[cursorVar] : null
      const first = firstVar ? vars[firstVar] : 100
      requests.push({ repo: name, cursor, first, kind: isIssues ? 'issues' : 'prs', batched: heads.length > 1 })
      if (!repo) { data[alias] = null; continue }
      if (repo.fail) return Object.assign(new Error('boom'), repo.fail)
      const all = (isIssues ? repo.issues : repo.prs) || []
      const start = cursor ? Number(cursor) : 0
      const conn = { totalCount: all.length, pageInfo: { hasNextPage: start + first < all.length, endCursor: String(start + first) }, nodes: all.slice(start, start + first) }
      data[alias] = isIssues ? { issues: conn } : { pullRequests: conn }
    }
    return data
  }
  return { handler, requests, queries, maxInflight: () => maxInflight, reposOf: (kind) => [...new Set(requests.filter((r) => !kind || r.kind === kind).map((r) => r.repo))] }
}
