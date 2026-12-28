import test from 'node:test'
import assert from 'node:assert/strict'
import { buildConfig, projectByKey } from '../projects/projectConfig.js'
import { createRegistryProvider, fetchLiveProjects, PROJECT_META_QUERY } from './liveRegistry.js'
import { assertReadOnlyGraphql } from './githubRead.js'

const cfg = buildConfig({ projects: { issues: { number: 2 }, pullRequests: { number: 3 } } })
const nodeFor = (key, offset) => {
  const p = projectByKey(cfg, key)
  const fields = Object.values(p.fields).map((f, i) => ({ id: `PVTSSF_${key}${offset}${i}`, name: f.name, options: Object.entries(f.options).map(([name], j) => ({ id: (offset * 1000 + i * 10 + j).toString(16).padStart(8, '0'), name })) }))
  return { id: `PVT_${key}${offset}`, number: p.number, fields: { nodes: fields } }
}
const fakeGql = (log = []) => assertReadOnlyGraphql({
  async query(doc, vars) {
    log.push(vars)
    const key = vars.number === 2 ? 'issues' : 'pullRequests'
    return { status: 200, headers: {}, body: { data: { organization: { projectV2: nodeFor(key, vars.number) } } } }
  },
})

test('השאילתה היא שאילתה בלבד (עוברת את assertQueryOnly) ומשרתת את שני הלוחות', async () => {
  const log = []
  const live = await fetchLiveProjects({ gql: fakeGql(log), projectsCfg: cfg })
  assert.deepEqual(Object.keys(live), ['issues', 'pullRequests'])
  assert.deepEqual(log.map((v) => v.number), [2, 3])
  assert.match(PROJECT_META_QUERY, /^query/)
})

test('createRegistryProvider: registry נבנה מהלוחות החיים, ממוטמן ל-TTL, ונבנה מחדש אחריו', async () => {
  let t = 1000
  const log = []
  const get = createRegistryProvider({ gql: fakeGql(log), projectsCfg: cfg, clock: () => t, ttlMs: 60_000 })
  const reg = await get()
  assert.deepEqual(reg.problems, [])
  assert.match(reg.projectId('issues'), /^PVT_issues/)
  assert.notEqual(reg.projectId('issues'), reg.projectId('pullRequests'))
  assert.equal(await get(), reg)
  assert.equal(log.length, 2, 'cached: no new queries')
  t += 61_000
  assert.notEqual(await get(), reg)
  assert.equal(log.length, 4)
})

test('לוח שלא נקרא (לא נגיש / לא קיים) זורק, ולא מחזיר registry חלקי', async () => {
  const gql = assertReadOnlyGraphql({ async query() { return { status: 200, headers: {}, body: { data: { organization: { projectV2: null } } } } } })
  await assert.rejects(() => createRegistryProvider({ gql, projectsCfg: cfg })(), /not readable/)
})
