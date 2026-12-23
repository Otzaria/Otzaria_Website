/**
 * מסלול ההעברה מקצה לקצה על ה-handlers והמתאמים האמיתיים: תצוגה מקדימה → אישור (approve-transfer) → אימות → סנכרון הלוח
 * (שירות הקליטה). GitHub הוא מצב בזיכרון ברמת ה-fetch, ומאגרי הניסוי בדויים: אין רשת ואין העברה חיה.
 * הרצה: node --test src/lib/devhub/transfer/transferFlow.qa.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createActionsGithub } from '../../devhubActions/github.js'
import { createIdempotencyStore, handleDevhubAction } from '../../devhubActions/handler.js'
import { createMemoryStore } from '../automation/store.js'
import { createIngestService } from '../../ingest/service.js'
import { createMemoryStore as createIngestStore } from '../../ingest/store.memory.js'
import { SECRET, NOW, deliver, issue as hookIssue, iso, liveCfg, repo as hookRepo, splitCfg, user } from '../../ingest/testFixtures.js'
import { createTransferGithub } from './github.js'
import { handleTransferOperation } from './handler.js'

const ENV = {
  NEXTAUTH_URL: 'https://otzaria.org', DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_ACTIONS_ENABLED: '1', DEVELOPER_HUB_ACTION_APPROVE_TRANSFER: '1', DEVELOPER_HUB_ACTIONS_DRY_RUN: '0',
  GITHUB_DEVHUB_ACTIONS_TOKEN: 'w', DEVELOPER_HUB_TRANSFER_ENABLED: '1', DEVELOPER_HUB_TRANSFER_CLONE: '1', DEVELOPER_HUB_TRANSFER_TEST_REPOS: 'xfer-a,xfer-b',
}
// בלי מאגרי בדיקה: השער של דיווח אמיתי חל
const REAL_ENV = { ...ENV, DEVELOPER_HUB_TRANSFER_TEST_REPOS: '' }
const quiet = { info() {}, warn() {} }
const post = (path) => new Request(`https://otzaria.org${path}`, { method: 'POST', headers: { origin: 'https://otzaria.org', 'sec-fetch-site': 'same-origin' } })
const conn = (names, key) => ({ nodes: names.map((n) => ({ [key]: n })), pageInfo: { hasNextPage: false } })

/** GitHub בזיכרון: issue אחד שיכול לעבור בין מאגרים. onMutation מאפשר לדמות תקלה אחרי שההעברה כבר בוצעה בפועל */
function world({ labels = ['bug'], role = () => 'write', onMutation = null, env = ENV } = {}) {
  const it = { nodeId: 'I_old', repo: 'xfer-a', number: 5, title: 'כותרת', body: 'גוף', labels: [...labels], assignees: ['dev-a'], state: 'OPEN', comments: 2 }
  const repoLabels = { 'xfer-a': ['bug', 'from-app'], 'xfer-b': ['bug', 'from-app'] }
  const past = new Map() // "repo#n" ישן → המיקום הנוכחי (ה-301 של GitHub)
  const mutations = []
  const at = (repo, number) => it.repo === repo && it.number === number
  const json = (body, status = 200) => Response.json(body, { status })
  const fetchImpl = async (url, init = {}) => {
    const path = new URL(url).pathname
    if (path === '/user/1') return json({ id: 1, login: 'dev-a' })
    let m = /^\/repos\/Otzaria\/([^/]+)\/collaborators\/dev-a\/permission$/.exec(path)
    if (m) { const r = role(m[1]); return r ? json({ role_name: r, permission: r }) : json({ message: 'Not Found' }, 404) }
    if (/^\/repos\/Otzaria\/[^/]+\/assignees\//.test(path)) return new Response(null, { status: 204 })
    m = /^\/repos\/Otzaria\/([^/]+)\/issues\/(\d+)$/.exec(path)
    if (m) {
      const here = at(m[1], Number(m[2])) || past.has(`${m[1]}#${m[2]}`)
      return here ? json({ number: it.number, node_id: it.nodeId, repository_url: `https://api.github.com/repos/Otzaria/${it.repo}` }) : json({ message: 'Not Found' }, 404)
    }
    if (path !== '/graphql') return json({ message: 'Not Found' }, 404)
    const { query, variables: v } = JSON.parse(init.body)
    if (/transferIssue/.test(query)) {
      mutations.push({ variables: v, token: init.headers.Authorization })
      past.set(`${it.repo}#${it.number}`, true)
      Object.assign(it, { repo: v.repositoryId.slice(2), number: 9, nodeId: 'I_new' })
      return onMutation?.() ?? json({ data: { transferIssue: { issue: { url: `https://github.com/Otzaria/${it.repo}/issues/9` } } } })
    }
    if (/hasIssuesEnabled/.test(query)) return json({ data: { repository: { id: `R_${v.name}`, isArchived: false, hasIssuesEnabled: true, visibility: 'PUBLIC', labels: conn(repoLabels[v.name], 'name') } } })
    if (/issue\(number/.test(query)) {
      const node = !at(v.name, v.number) ? null : {
        id: it.nodeId, databaseId: 1, number: it.number, title: it.title, body: it.body, url: 'u', state: it.state, updatedAt: 't', comments: { totalCount: it.comments },
        repository: { name: it.repo, owner: { login: 'Otzaria' } }, labels: conn(it.labels, 'name'), assignees: conn(it.assignees, 'login'),
      }
      return json({ data: { repository: { visibility: 'PUBLIC', isArchived: false, issue: node } } })
    }
    return json({ data: { repository: { id: `R_${v.name}` } } })
  }
  const store = createMemoryStore()
  const idempotency = createIdempotencyStore()
  const base = { env, logger: quiet, getSession: async () => ({ user: { id: 'u1' } }), loadUser: async () => ({ role: 'developer' }), getIdentity: async () => ({ id: 1, login: 'dev-a' }) }
  return {
    it, mutations,
    tool: (body, reports) => handleTransferOperation({ request: post('/api/developers/transfer'), body }, { ...base, store, reports, github: createTransferGithub({ readToken: 'r', writeToken: null, fetchImpl }) }),
    approve: (key, o = {}) => handleDevhubAction({ request: post('/api/developers/actions'), body: { action: 'approve-transfer', repo: 'xfer-a', number: 5, targetRepo: 'xfer-b', expected: 'xfer-a', idempotencyKey: key, ...o } }, {
      ...base, idempotency, github: createActionsGithub({ readToken: 'r', writeToken: 'w', fetchImpl }), reports: o.reports,
    }),
  }
}
const PREVIEW = { op: 'transfer-preview', repo: 'xfer-a', number: 5, targetRepo: 'xfer-b' }

test('העברה בין שני מאגרים מורשים: מוטציה אחת בטוקן הכתיבה, האימות עובר, ואישור חוזר לא מעביר שוב', async () => {
  const w = world()
  const preview = await w.tool(PREVIEW)
  assert.equal(preview.body.preview.canProceed, true, JSON.stringify(preview.body.preview.blockers))
  assert.equal(w.mutations.length, 0, 'תצוגה מקדימה אינה כותבת')
  const done = await w.approve('approve-key-1')
  assert.deepEqual([done.status, done.body.result], [200, 'done'])
  assert.deepEqual(w.mutations, [{ variables: { issueId: 'I_old', repositoryId: 'R_xfer-b' }, token: 'Bearer w' }])
  const again = await w.approve('approve-key-1')
  const otherKey = await w.approve('approve-key-2')
  assert.equal(again.status, 404, 'ה-issue כבר לא במאגר המקור')
  assert.equal(otherKey.status, 404)
  assert.equal(w.mutations.length, 1, 'אין העברה כפולה')
  const verify = await w.tool({ op: 'transfer-verify', repo: 'xfer-a', number: 5, snapshotKey: preview.body.snapshotKey })
  assert.equal(verify.body.verification.ok, true, JSON.stringify(verify.body.verification.checks.filter((c) => c.status !== 'pass')))
  assert.deepEqual([verify.body.location.repo, verify.body.location.number], ['xfer-b', 9])
})

test('שתי לחיצות אישור בו-זמנית: העברה אחת', async () => {
  const w = world()
  const results = await Promise.all([w.approve('approve-key-1'), w.approve('approve-key-1')])
  assert.equal(w.mutations.length, 1)
  assert.deepEqual(results.map((r) => r.status), [200, 200])
  assert.equal(results.filter((r) => r.body.replay).length, 1)
})

test('העברה למאגר בלי הרשאה: התצוגה והאישור נדחים (403) לפני כל כתיבה; גם הרשאת triage ביעד אינה מספיקה לאישור', async () => {
  for (const have of [null, 'triage']) {
    const w = world({ role: (r) => (r === 'xfer-b' ? have : 'write') })
    const preview = await w.tool(PREVIEW)
    if (have) assert.ok(preview.body.preview.blockers.some((b) => b.code === 'target_permission'))
    else assert.equal(preview.status, 403)
    assert.deepEqual([(await w.approve('approve-key-1')).status, w.mutations.length], [403, 0])
  }
})

test('נתק אחרי שההעברה בוצעה בפועל: "לא ודאי", ניסיון חוזר באותו מפתח לא שולח שוב, והאימות מוצא את המיקום החדש', async () => {
  const w = world({ onMutation: () => new Response('<html>', { status: 502 }) })
  const preview = await w.tool(PREVIEW)
  const first = await w.approve('approve-key-1')
  assert.deepEqual([first.status, first.body.uncertain], [502, true])
  await w.approve('approve-key-1')
  await w.approve('approve-key-2')
  assert.equal(w.mutations.length, 1)
  const verify = await w.tool({ op: 'transfer-verify', repo: 'xfer-a', number: 5, snapshotKey: preview.body.snapshotKey })
  assert.equal(verify.body.verification.ok, true)
})

test('הפריט השתנה בין התצוגה לאישור: תווית דיווח שנוספה מפעילה את השער מחדש; שינוי תוכן מבטל אישור של שכפול', async () => {
  const w = world({ env: REAL_ENV })
  assert.equal((await w.tool(PREVIEW)).body.preview.canProceed, true)
  w.it.labels.push('from-app')
  const blocked = await w.approve('approve-key-1')
  assert.deepEqual([blocked.status, blocked.body.error, w.mutations.length], [409, 'transfer_blocked', 0])
  w.it.labels = ['bug']
  const clone = { repo: 'xfer-a', number: 5, targetRepo: 'xfer-b', edits: {} }
  const shown = await w.tool({ op: 'clone-preview', ...clone })
  w.it.title = 'כותרת אחרת'
  const stale = await w.tool({ op: 'clone', ...clone, digest: shown.body.digest })
  assert.deepEqual([stale.status, stale.body.error], [409, 'conflict'])
})

test('דיווח שזוהה רק לפי הקישור במסד (בלי תווית) חסום גם הוא', async () => {
  const w = world({ env: REAL_ENV })
  const r = await w.approve('approve-key-1', { reports: { byLocation: async () => ({ reportId: 'rep-1', history: [] }) } })
  assert.deepEqual([r.status, r.body.error, w.mutations.length], [409, 'transfer_blocked', 0])
})

test('סנכרון הלוח אחרי ההעברה: הפריט החדש נוסף פעם אחת עם השדות של הישן, הישן מסומן ולא מתעדכן יותר, ומשלוח חוזר אינו מוסיף', async () => {
  const w = world()
  const store = createIngestStore()
  const svc = createIngestService({ store, cfg: liveCfg(), projectsCfg: splitCfg(), secret: SECRET, github: null, clock: () => NOW })
  const [a, b] = [hookRepo('xfer-a'), hookRepo('xfer-b')]
  const before = hookIssue(a, 5, { node_id: 'I_old', updated_at: iso(-4) })
  const send = async (payload, id) => { await svc.receiveWebhook(deliver('issues', payload, { id })); await svc.processInbox() }
  await send({ action: 'opened', issue: before, repository: a, sender: user() })
  for (const op of await store.listOps()) await store.ackOp(op.opKey, NOW)
  const rec = await store.getItem('issues', 'I_old')
  await store.putItem({ ...rec, phase: 'added', projectItemId: 'PVTI_1', fields: { ...rec.fields, status: { optionName: 'בעבודה' }, area: { optionName: 'אתר' } } }, { expectV: rec.v })

  assert.equal((await w.approve('approve-key-1')).body.result, 'done')
  // האירוע ש-GitHub שולח על המצב שנוצר בפועל
  const moved = hookIssue(b, w.it.number, { node_id: w.it.nodeId, updated_at: iso(-1) })
  const event = { action: 'transferred', issue: { ...before, updated_at: iso(-1) }, repository: a, sender: user(), changes: { new_issue: moved, new_repository: b } }
  await send(event, 'delivery-transfer-1')
  await send(event, 'delivery-transfer-1') // אותו משלוח
  await send(event, 'delivery-transfer-2') // משלוח חוזר במזהה אחר
  const adds = (await store.listOps({ status: 'pending' })).filter((op) => op.type.startsWith('add'))
  assert.equal(adds.length, 1, JSON.stringify(await store.listOps()))
  const now = await store.getItem('issues', 'I_new')
  assert.deepEqual([now.transferredFrom, now.fields.status.optionName, now.fields.area.optionName], ['I_old', 'בעבודה', 'אתר'])
  assert.equal((await store.getItem('issues', 'I_old')).transferredTo, 'I_new')
  const opsBefore = (await store.listOps()).length
  await send({ action: 'closed', issue: { ...before, state: 'closed', updated_at: iso(0) }, repository: a, sender: user() })
  assert.equal((await store.listOps()).length, opsBefore, 'אירוע על הצומת הישן אינו יוצר כתיבה')
})
