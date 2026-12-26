/**
 * העשרת issues בשדות לוח העבודה (projectFields.js): Status ותחום מה-Project, ועדיפות משדה ה-issue של
 * הארגון — לסינון "תחום / עדיפות / מצב" ברשימות. קריאה בלבד (GraphQL nodes, באצוות).
 *
 * issue שאינו בלוח: התחום נלקח מהתחום של המאגר בקטלוג (areaSource:'repo', מסומן כך בתצוגה), ו-Status
 * ועדיפות ריקים. כישלון ההעשרה לא מפיל את הרשימה: הפריטים חוזרים עם התחום של המאגר בלבד, ו-metaFailed:true.
 */
import { chunk, mapLimit } from './concurrency.js'
import { AREA_FIELD, PRIORITY_FIELD, PROJECT_NUMBER, PROJECT_OWNER, STATUS_FIELD } from './projectFields.js'

const BATCH = 50
const META_CONCURRENCY = 4

export const ISSUE_META_QUERY = `query($ids:[ID!]!){nodes(ids:$ids){... on Issue{id updatedAt
 projectItems(first:10){nodes{id project{id number owner{... on Organization{login}}}
  status:fieldValueByName(name:"${STATUS_FIELD}"){... on ProjectV2ItemFieldSingleSelectValue{name optionId}}
  area:fieldValueByName(name:"${AREA_FIELD}"){... on ProjectV2ItemFieldSingleSelectValue{name optionId}}}}
 issueFieldValues(first:10){nodes{... on IssueFieldSingleSelectValue{name optionId field{... on IssueFieldSingleSelect{id name}}}}}}}}`

/**
 * השדות מתוך node של issue (צורת ISSUE_META_QUERY). טהור.
 * @returns {{ projectItemId: string|null, status: string|null, area: string|null, priority: string|null, updatedAt: string|null }}
 */
export function issueMetaFromNode(node, { owner = PROJECT_OWNER, number = PROJECT_NUMBER } = {}) {
  const item = (node?.projectItems?.nodes || []).find((n) => n?.project?.number === number && n.project.owner?.login === owner)
  const priority = (node?.issueFieldValues?.nodes || []).find((v) => v?.field?.name === PRIORITY_FIELD)
  return {
    projectItemId: item?.id ?? null,
    status: item?.status?.name ?? null,
    area: item?.area?.name ?? null,
    priority: priority?.name ?? null,
    updatedAt: node?.updatedAt ?? null,
  }
}

/** מפה nodeId → meta, באצוות של 50 */
export async function fetchIssueMeta(github, nodeIds) {
  const ids = [...new Set(nodeIds.filter(Boolean))]
  const out = new Map()
  // אצוות של 50 במקביל מוגבל (לא ברצף): 300 issues = 6 אצוות, לא 6 הלוך-חזור סדרתיים
  const batches = chunk(ids, BATCH)
  const results = await mapLimit(batches, META_CONCURRENCY, (batch) => github.graphql(ISSUE_META_QUERY, { ids: batch }))
  for (const data of results) for (const node of data?.nodes || []) if (node?.id) out.set(node.id, issueMetaFromNode(node))
  return out
}

/** החלת meta על שורה (טהור); בלי תחום בלוח — התחום של המאגר */
export function withMeta(row, meta, repoAreas = {}) {
  const repoArea = repoAreas[row.repo] || null
  return {
    ...row,
    status: meta?.status ?? null,
    priority: meta?.priority ?? null,
    area: meta?.area || repoArea,
    areaSource: meta?.area ? 'project' : repoArea ? 'repo' : null,
  }
}

/**
 * @param {{ graphql: Function }} github
 * @param {object[]} rows  שורות issue עם nodeId (githubQueries.toIssueRow)
 * @param {Record<string,string>} repoAreas  repo → תחום המאגר בקטלוג
 */
export async function enrichIssues(github, rows, repoAreas = {}) {
  if (!rows.length) return { rows, metaFailed: false }
  try {
    const meta = await fetchIssueMeta(github, rows.map((r) => r.nodeId))
    return { rows: rows.map((r) => withMeta(r, meta.get(r.nodeId), repoAreas)), metaFailed: false }
  } catch (error) {
    console.error('Developer hub: issue metadata failed:', error?.message)
    return { rows: rows.map((r) => withMeta(r, null, repoAreas)), metaFailed: true }
  }
}
