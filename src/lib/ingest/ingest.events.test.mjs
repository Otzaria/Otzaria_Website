/** כיסוי האירועים של PLAN §9 שלא היה להם מטפל: עריכה, תוויות, הקצאה, התקנת ה-App, שינויים אנושיים בלוח. הכל מול GitHub מדומה. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createIngestService } from './service.js'
import { createMemoryStore } from './store.memory.js'
import { reduceWebhook, SUPPORTED_EVENTS } from './events.js'
import { APP_MANIFEST, installationPermissionProblems } from './permissions.js'
import { repo, issue, pull, user, iso, NOW, SECRET, splitCfg, liveCfg, deliver, issuesEvent, prEvent } from './testFixtures.js'

function setup({ cfg = liveCfg(), store = createMemoryStore(), getRegistry = null } = {}) {
  let t = NOW
  const svc = createIngestService({ store, cfg, projectsCfg: splitCfg(), secret: SECRET, getRegistry, clock: () => t })
  const send = async (event, payload) => { const r = await svc.receiveWebhook(deliver(event, payload)); await svc.processInbox(); return r }
  return { store, svc, send, tick: (ms) => { t += ms } }
}
const pending = (store) => store.listOps({ status: 'pending' })
/** מדמה הרצה של התור: הפריט בלוח. */
async function onBoard(store, projectKey, nodeId, over = {}) {
  for (const op of await store.listOps()) await store.ackOp(op.opKey, NOW)
  const rec = await store.getItem(projectKey, nodeId)
  await store.putItem({ ...rec, phase: 'added', projectItemId: 'PVTI_1', ...over }, { expectV: rec.v })
}
const boardEvent = (action, nodeId, { by = user('alice'), change, itemId = 'PVTI_1' } = {}) => ({
  action, sender: by, projects_v2_item: { node_id: itemId, project_node_id: 'PVT_x', content_node_id: nodeId, content_type: 'Issue' }, ...(change ? { changes: { field_value: change } } : {}),
})
const single = (name, to, over = {}) => ({ field_node_id: 'PVTSSF_1', field_type: 'single_select', field_name: name, project_number: 2, from: null, to: to && { id: 'aaaaaaaa', name: to }, ...over })

test('labels: a label that arrives after opening changes מקור with one set_fields (auto-report -> אוטומציה, codex -> סוכן), unlabeled reverts it, an irrelevant label writes nothing', async () => {
  const { store, send } = setup()
  const r = repo('otzaria'); const i = issue(r, 1, { updated_at: iso(-3) }); const p = pull(r, 2, { updated_at: iso(-3) })
  await send('issues', issuesEvent(r, 'opened', i)); await onBoard(store, 'issues', i.node_id)
  await send('pull_request', prEvent(r, 'opened', p)); await onBoard(store, 'pullRequests', p.node_id)
  assert.equal((await send('issues', issuesEvent(r, 'labeled', { ...i, labels: [{ name: 'auto-report' }], updated_at: iso(-2) }))).body.status, 'accepted')
  let ops = await pending(store)
  assert.deepEqual(ops.map((o) => [o.type, o.fields]), [['set_fields', { source: { optionName: 'אוטומציה' } }]])
  assert.equal((await store.getItem('issues', i.node_id)).hidden, true)
  await store.ackOp(ops[0].opKey, NOW)
  await send('issues', issuesEvent(r, 'unlabeled', { ...i, updated_at: iso(-1.5) }))
  ops = await pending(store)
  assert.deepEqual(ops.map((o) => o.fields.source.optionName), ['אדם'])
  await store.ackOp(ops[0].opKey, NOW)
  await send('issues', issuesEvent(r, 'labeled', { ...i, labels: [{ name: 'bug' }], updated_at: iso(-1) }))
  assert.equal((await pending(store)).length, 0)
  await send('pull_request', prEvent(r, 'labeled', { ...p, labels: [{ name: 'codex' }], updated_at: iso(-1) }))
  assert.deepEqual((await pending(store)).map((o) => [o.project, o.fields]), [['pullRequests', { source: { optionName: 'סוכן' } }]])
})

test('labels: removing an excluded label brings the item in', async () => {
  const { store, send } = setup({ cfg: liveCfg({ OTZ_INGEST_EXCLUDE_LABELS: 'auto-report' }) })
  const r = repo('otzaria'); const i = issue(r, 1, { labels: [{ name: 'auto-report' }], updated_at: iso(-3) })
  await send('issues', issuesEvent(r, 'opened', i))
  assert.equal(await store.getItem('issues', i.node_id), null)
  await send('issues', issuesEvent(r, 'unlabeled', { ...i, labels: [], updated_at: iso(-2) }))
  assert.equal((await pending(store))[0].type, 'add_item')
})

test('edited / assigned / unassigned: nothing to write for a tracked item (the board shows assignees and titles itself), and an item whose "opened" was lost is picked up', async () => {
  const { store, send } = setup()
  const r = repo('otzaria'); const i = issue(r, 1, { updated_at: iso(-3) }); const p = pull(r, 2, { updated_at: iso(-3) })
  await send('issues', issuesEvent(r, 'opened', i)); await onBoard(store, 'issues', i.node_id)
  await send('pull_request', prEvent(r, 'opened', p)); await onBoard(store, 'pullRequests', p.node_id)
  for (const a of ['edited', 'assigned', 'unassigned']) assert.equal((await send('issues', issuesEvent(r, a, { ...i, updated_at: iso(-2) }))).body.status, 'accepted', a)
  for (const a of ['assigned', 'unassigned']) assert.equal((await send('pull_request', prEvent(r, a, { ...p, updated_at: iso(-2) }))).body.status, 'accepted', a)
  assert.equal((await pending(store)).length, 0)
  const lost = issue(r, 9)
  await send('issues', issuesEvent(r, 'assigned', lost))
  assert.deepEqual((await pending(store)).map((o) => [o.type, o.content.key]), [['add_item', 'otzaria#9']])
})

test('repository rename: the display key of tracked items follows the new name; same node id, no new item, no write', async () => {
  const { store, send } = setup()
  const r = repo('otzaria'); const i = issue(r, 1, { updated_at: iso(-3) })
  await send('issues', issuesEvent(r, 'opened', i)); await onBoard(store, 'issues', i.node_id)
  const renamed = { ...r, name: 'otzaria-app', full_name: 'Otzaria/otzaria-app' }
  await send('repository', { action: 'renamed', repository: renamed, changes: { repository: { name: { from: 'otzaria' } } }, sender: user('bob') })
  await send('issues', issuesEvent(renamed, 'edited', { ...i, updated_at: iso(-2) }))
  const all = await store.listItems('issues')
  assert.deepEqual(all.map((x) => [x.nodeId, x.key]), [[i.node_id, 'otzaria-app#1']])
  assert.equal((await pending(store)).length, 0)
})

test('repository created / transferred in: registered, included and marked for a sweep; transferred to another owner: no new items', async () => {
  const { store, send } = setup()
  const born = repo('brandnew')
  await send('repository', { action: 'created', repository: born, sender: user('bob') })
  assert.deepEqual(await store.getRepo(born.node_id).then((x) => [x.state, x.needsSweep]), ['active', true])
  const inn = repo('arrived')
  await send('repository', { action: 'transferred', repository: inn, changes: { owner: { from: { user: { login: 'someone' } } } }, sender: user('bob') })
  assert.deepEqual(await store.getRepo(inn.node_id).then((x) => [x.state, x.needsSweep]), ['active', true])
  await send('repository', { action: 'transferred', repository: { ...inn, owner: { login: 'elsewhere' }, full_name: 'elsewhere/arrived' }, sender: user('bob') })
  assert.deepEqual(await store.getRepo(inn.node_id).then((x) => [x.state, x.reason]), ['inaccessible', 'transferred_out'])
  await send('issues', issuesEvent(inn, 'opened', issue(inn, 1)))
  assert.equal((await store.listItems('issues')).length, 0)
})

test('installation_repositories: added is registered for a sweep, removed becomes inaccessible, added again is restored', async () => {
  const { store, send } = setup()
  const r = repo('later'); const short = { id: r.id, node_id: r.node_id, name: r.name, full_name: r.full_name, private: false }
  const ev = (action, a, b) => ({ action, installation: { id: 1, account: { login: 'Otzaria' } }, repositories_added: a, repositories_removed: b, sender: user('owner') })
  await send('installation_repositories', ev('added', [short], []))
  assert.deepEqual(await store.getRepo(r.node_id).then((x) => [x.state, x.needsSweep]), ['active', true])
  await send('installation_repositories', ev('removed', [], [short]))
  assert.deepEqual(await store.getRepo(r.node_id).then((x) => [x.state, x.reason]), ['inaccessible', 'installation_removed'])
  await send('installation_repositories', ev('added', [short], []))
  assert.equal((await store.getRepo(r.node_id)).state, 'active')
})

const GRANTED = { metadata: 'read', issues: 'read', pull_requests: 'read', checks: 'read', actions: 'read', statuses: 'read', organization_projects: 'write' }
const instEvent = (action, over = {}, extra = {}) => ({ action, installation: { id: 7, account: { login: 'Otzaria' }, permissions: GRANTED, repository_selection: 'all', ...over }, sender: user('owner'), ...extra })

test('installation: created registers its repositories; suspend and deleted raise an alert and touch no repo or item; unsuspend clears it; another account is ignored', async () => {
  const { store, svc, send } = setup()
  const r = repo('otzaria'); const i = issue(r, 1)
  await send('issues', issuesEvent(r, 'opened', i))
  const n = repo('fresh')
  await send('installation', instEvent('created', {}, { repositories: [{ id: n.id, node_id: n.node_id, name: n.name, full_name: n.full_name, private: false }] }))
  assert.equal((await store.getRepo(n.node_id)).needsSweep, true)
  assert.deepEqual((await svc.health()).alerts, [])
  for (const action of ['suspend', 'deleted']) {
    await send('installation', instEvent(action))
    const h = await svc.health()
    assert.deepEqual(h.alerts.map((a) => a.code), ['installation_inactive'], action)
    assert.equal((await store.getRepo(r.node_id)).state, 'active', 'an outage is not a repo deletion')
    assert.equal((await store.getItem('issues', i.node_id)).phase, 'queued')
  }
  await send('installation', instEvent('unsuspend'))
  assert.deepEqual((await svc.health()).alerts, [])
  await send('installation', instEvent('suspend', { account: { login: 'someone-else' } }))
  assert.deepEqual((await svc.health()).alerts, [])
})

test('installation permissions: anything above the minimum or missing is an alert (new_permissions_accepted); Projects write is required only when writes are on', async () => {
  assert.deepEqual(installationPermissionProblems(GRANTED, { needWrite: true }), [])
  assert.deepEqual(installationPermissionProblems({ ...GRANTED, organization_projects: 'read' }, { needWrite: false }), [])
  assert.deepEqual(installationPermissionProblems({ ...GRANTED, organization_projects: 'read' }, { needWrite: true }).map((p) => [p.code, p.perm]), [['permission_missing', 'projects']])
  assert.deepEqual(installationPermissionProblems({ ...GRANTED, issues: 'write', contents: 'read', checks: undefined }, { needWrite: true }).map((p) => [p.code, p.perm]).sort(), [['extra_permission', 'contents'], ['permission_missing', 'checks'], ['permission_too_high', 'issues']])
  const { svc, send } = setup()
  await send('installation', instEvent('new_permissions_accepted', { permissions: { ...GRANTED, contents: 'write' } }))
  assert.deepEqual((await svc.health()).alerts.map((a) => a.code), ['installation_permissions'])
  await send('installation', instEvent('new_permissions_accepted'))
  assert.deepEqual((await svc.health()).alerts, [])
})

test('board edits by a person: Status and תחום are remembered, so reopening does not reset them and a transfer carries them to the new issue', async () => {
  const { store, send } = setup()
  const a = repo('alpha'); const b = repo('beta'); const i = issue(a, 1, { updated_at: iso(-3) })
  await send('issues', issuesEvent(a, 'opened', i)); await onBoard(store, 'issues', i.node_id)
  await send('projects_v2_item', boardEvent('edited', i.node_id, { change: single('Status', 'בעבודה') }))
  await send('projects_v2_item', boardEvent('edited', i.node_id, { change: single('תחום', 'אתר') }))
  const rec = await store.getItem('issues', i.node_id)
  assert.deepEqual([rec.statusBy, rec.fields.status.optionName, rec.fields.area.optionName], ['human', 'בעבודה', 'אתר'])
  await send('issues', issuesEvent(a, 'closed', { ...i, state: 'closed', closed_at: iso(-2), updated_at: iso(-2) }))
  await send('issues', issuesEvent(a, 'reopened', { ...i, updated_at: iso(-1) }))
  assert.equal((await pending(store)).length, 0, 'the status a person set is not overwritten')
  const ni = issue(b, 5, { updated_at: iso(-0.5) })
  await send('issues', { action: 'transferred', issue: i, repository: a, sender: user('bob'), changes: { new_issue: ni, new_repository: b } })
  const add = (await pending(store)).find((o) => o.content.nodeId === ni.node_id)
  assert.deepEqual([add.fields.status.optionName, add.fields.area.optionName], ['בעבודה', 'אתר'])
})

test('board edits: ignored when a bot (this App) made them, on another board, or on a field the service owns; clearing a field is remembered', async () => {
  const { store, send } = setup()
  const r = repo('alpha'); const i = issue(r, 1); const p = pull(r, 2)
  await send('issues', issuesEvent(r, 'opened', i)); await onBoard(store, 'issues', i.node_id)
  await send('pull_request', prEvent(r, 'opened', p)); await onBoard(store, 'pullRequests', p.node_id)
  const before = await store.getItem('issues', i.node_id)
  assert.equal((await send('projects_v2_item', boardEvent('edited', i.node_id, { by: user('otzaria-project-sync[bot]', 'Bot'), change: single('Status', 'בעבודה') }))).body.reason, 'board_edit_by_bot')
  await send('projects_v2_item', boardEvent('edited', i.node_id, { itemId: 'PVTI_other', change: single('Status', 'בעבודה') }))
  await send('projects_v2_item', boardEvent('edited', i.node_id, { change: single('Priority', 'P1') }))
  assert.deepEqual(await store.getItem('issues', i.node_id), before)
  await send('projects_v2_item', boardEvent('edited', p.node_id, { change: single('ממתין', 'תלות') }))
  assert.equal((await store.getItem('pullRequests', p.node_id)).fields.waiting, undefined, 'ממתין of a PR is derived by the service')
  await send('projects_v2_item', boardEvent('edited', i.node_id, { change: single('Status', null) }))
  const cleared = await store.getItem('issues', i.node_id)
  assert.deepEqual([cleared.statusBy, cleared.fields.status], ['human', undefined])
})

test('PR status set by a person holds while the PR is open, and closing it still records the fact (מוזג)', async () => {
  const { store, send } = setup()
  const r = repo('alpha'); const p = pull(r, 2, { updated_at: iso(-3) })
  await send('pull_request', prEvent(r, 'opened', p)); await onBoard(store, 'pullRequests', p.node_id)
  await send('projects_v2_item', boardEvent('edited', p.node_id, { change: single('Status', 'בעבודה') }))
  await send('pull_request', prEvent(r, 'converted_to_draft', { ...p, draft: true, updated_at: iso(-2) }))
  await send('pull_request', prEvent(r, 'ready_for_review', { ...p, updated_at: iso(-1.5) }))
  assert.equal((await pending(store)).length, 0)
  await send('pull_request', prEvent(r, 'closed', { ...p, state: 'closed', merged_at: iso(-1), closed_at: iso(-1), updated_at: iso(-1) }))
  assert.deepEqual((await pending(store)).map((o) => o.fields), [{ status: { optionName: 'מוזג' } }])
})

test('removed from the board and added back by a person: the tombstone is lifted and the item is tracked again; a bot, or a board that is not ours, does not lift it', async () => {
  const { store, send } = setup({ getRegistry: async () => ({ projectId: () => 'PVT_x' }) })
  const r = repo('alpha'); const i = issue(r, 1, { updated_at: iso(-3) })
  await send('issues', issuesEvent(r, 'opened', i)); await onBoard(store, 'issues', i.node_id)
  await send('projects_v2_item', boardEvent('deleted', i.node_id))
  const phase = async () => (await store.getItem('issues', i.node_id)).phase
  assert.equal(await phase(), 'removed_by_human')
  await send('projects_v2_item', boardEvent('created', i.node_id, { itemId: 'PVTI_2', by: user('x[bot]', 'Bot') }))
  const foreign = boardEvent('created', i.node_id, { itemId: 'PVTI_3' }); foreign.projects_v2_item.project_node_id = 'PVT_other'
  await send('projects_v2_item', foreign)
  assert.equal(await phase(), 'removed_by_human')
  await send('projects_v2_item', boardEvent('created', i.node_id, { itemId: 'PVTI_2' }))
  const rec = await store.getItem('issues', i.node_id)
  assert.deepEqual([rec.phase, rec.projectItemId], ['added', 'PVTI_2'])
  assert.equal(await store.getTombstone('issues', i.node_id, NOW), null)
})

test('review requested / removed, workflow_run and check_suite: each marks exactly its PR for a refresh', async () => {
  const r = repo('otzaria')
  const events = [
    ['pull_request', (p) => ({ action: 'review_requested', pull_request: p, repository: r, sender: user('bob') })],
    ['pull_request', (p) => ({ action: 'review_request_removed', pull_request: p, repository: r, sender: user('bob') })],
    ['workflow_run', (p) => ({ action: 'completed', workflow_run: { pull_requests: [{ number: p.number }] }, repository: r, sender: user('x', 'Bot') })],
    ['check_suite', (p) => ({ action: 'completed', check_suite: { pull_requests: [{ number: p.number }] }, repository: r, sender: user('x', 'Bot') })],
  ]
  for (const [event, build] of events) {
    const { store, send } = setup()
    const p = pull(r, 2); const other = pull(r, 3)
    await send('pull_request', prEvent(r, 'opened', p)); await send('pull_request', prEvent(r, 'opened', other))
    const payload = build(p)
    await send(event, payload)
    const stale = (await store.listItems('pullRequests')).filter((x) => x.signalsStale).map((x) => x.number)
    assert.deepEqual(stale, [2], `${event}.${payload.action}`)
  }
})

test('every subscribed event of the App manifest has a handler, and every handled event is subscribed or automatic', () => {
  const automatic = ['installation', 'installation_repositories'] // נשלחים לכל App בלי הרשמה; אי אפשר להירשם אליהם במניפסט
  assert.deepEqual([...APP_MANIFEST.events, ...automatic].sort(), Object.keys(SUPPORTED_EVENTS).sort())
  assert.equal(reduceWebhook('installation', { action: 'created', installation: null }).invalid, true)
})
