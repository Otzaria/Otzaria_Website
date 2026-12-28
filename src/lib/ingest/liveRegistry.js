/**
 * מזהי ה-Project והשדות החיים (קריאה בלבד, שאילתת GraphQL) ← registry לביצוע הכתיבה. registry עם problems = ה-executor מסרב לכתוב.
 * ה-transport הוא `{ query(doc, vars) }` של githubRead (assertReadOnlyGraphql), כך שגם כאן אי אפשר לכתוב.
 */
import { buildRegistry, projectByKey } from '../projects/projectConfig.js'

export const PROJECT_META_QUERY = `query($org:String!,$number:Int!){organization(login:$org){projectV2(number:$number){id number
 fields(first:50){nodes{... on ProjectV2SingleSelectField{id name options{id name}} ... on ProjectV2Field{id name dataType}}}}}}`

export async function fetchLiveProjects({ gql, projectsCfg }) {
  const keys = projectsCfg.mode === 'single' ? ['issues'] : ['issues', 'pullRequests']
  const live = {}
  for (const key of keys) {
    const r = await gql.query(PROJECT_META_QUERY, { org: projectsCfg.org, number: projectByKey(projectsCfg, key).number })
    const node = r?.body?.data?.organization?.projectV2
    if (r?.status !== 200 || !node?.id) throw new Error(`live project ${key} not readable (status ${r?.status})`)
    live[key] = node
  }
  return live
}

/** מחזיר `getRegistry()` עם מטמון קצר (ברירת מחדל 5 דקות), כדי שכל drain לא ישלוף את מטא-הדאטה מחדש. */
export function createRegistryProvider({ gql, projectsCfg, clock = Date.now, ttlMs = 5 * 60 * 1000 }) {
  let cached = null
  return async function getRegistry() {
    if (cached && clock() - cached.at < ttlMs) return cached.registry
    const registry = buildRegistry(projectsCfg, await fetchLiveProjects({ gql, projectsCfg }))
    cached = { at: clock(), registry }
    return registry
  }
}
