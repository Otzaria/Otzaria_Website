// Apply viewer-scoped repository access before querying or counting internal
// report queues. Current issueRepo takes precedence over the product fallback.
import { PRODUCT_KEYS, getProduct, productFilter } from '../app-reports/products.js'

export function reportRepoFilter(query, allowedRepos, { includeLinked = false } = {}) {
  if (allowedRepos == null) return query
  const names = new Set(allowedRepos.map((r) => r.toLowerCase()))
  const exact = [...names].map((r) => new RegExp('^' + r.replace(/[.*+?^$${}()|[\]\\]/g, '\\$&') + '$', 'i'))
  const products = PRODUCT_KEYS.filter((k) => names.has(getProduct(k).repo.toLowerCase())).map((k) => ({ issueRepo: null, ...productFilter(k) }))
  const filters = [query, { $or: [{ issueRepo: { $in: exact } }, ...products] }]
  if (includeLinked) filters.push({ $or: [{ 'triage.linkedIssueRepo': null }, { 'triage.linkedIssueRepo': { $in: exact } }] })
  return { $and: filters }
}
