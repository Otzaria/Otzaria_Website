/**
 * הקריאה והכתיבה של חבילת הפעולות (github.js) ומתגיה (flags.js). fetch מדומה — אין רשת ואין כתיבה אמיתית.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createActionsGithub, issueStateFromNode, projectMetaFromNode } from './github.js'
import { actionFlagName, actionsWriteToken, isActionEnabled, isActionsEnabled, isDryRunForced } from './flags.js'

function fakeFetch(handler) {
  const calls = []
  const impl = async (url, init = {}) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : null })
    const { status = 200, body = {} } = handler(url, init, calls.length)
    return { status, ok: status < 300, headers: { get: () => null }, text: async () => JSON.stringify(body) }
  }
  return { impl, calls }
}

test('flags: הכול כבוי כברירת מחדל; dry-run פועל אלא אם כובה במפורש', () => {
  assert.equal(isActionsEnabled({}), false)
  assert.equal(isActionsEnabled({ DEVELOPER_HUB_ACTIONS_ENABLED: '1' }), false, 'צריך גם את מתג האזור')
  assert.equal(isActionsEnabled({ DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_ACTIONS_ENABLED: 'true' }), true)
  assert.equal(actionFlagName('set-area'), 'DEVELOPER_HUB_ACTION_SET_AREA')
  assert.equal(isActionEnabled('set-area', { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_ACTIONS_ENABLED: '1' }), false)
  assert.equal(isActionEnabled('set-area', { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_ACTION_SET_AREA: '1' }), false, 'בלי המתג הראשי')
  assert.equal(isActionEnabled('set-area', { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_ACTIONS_ENABLED: '1', DEVELOPER_HUB_ACTION_SET_AREA: '1' }), true)
  assert.equal(isDryRunForced({}), true)
  assert.equal(isDryRunForced({ DEVELOPER_HUB_ACTIONS_DRY_RUN: 'yes' }), true)
  assert.equal(isDryRunForced({ DEVELOPER_HUB_ACTIONS_DRY_RUN: '0' }), false)
  assert.equal(actionsWriteToken({ GITHUB_DEVHUB_TOKEN: 'read' }), null, 'טוקן הקריאה אינו טוקן כתיבה')
})

test('issueStateFromNode / projectMetaFromNode', () => {
  const s = issueStateFromNode({
    id: 'I', number: 3, state: 'OPEN', updatedAt: 'u', repository: { name: 'otzaria' }, labels: { nodes: [{ name: 'bug' }] }, assignees: { nodes: [{ login: 'a' }] },
    projectItems: { nodes: [{ id: 'P', project: { number: 2, owner: { login: 'Otzaria' } }, status: { name: 'בעבודה' }, area: { name: 'PDF' } }] }, issueFieldValues: { nodes: [] },
  })
  assert.deepEqual(s, { issueId: 'I', number: 3, repo: 'otzaria', repoOwner: null, state: 'OPEN', updatedAt: 'u', labels: ['bug'], assignees: ['a'], projectItemId: 'P', status: 'בעבודה', area: 'PDF', priority: null, effort: null, issueType: null, milestoneNumber: null })
  assert.equal(issueStateFromNode(null), null)
  assert.deepEqual(projectMetaFromNode({ id: 'PVT', fields: { nodes: [{ id: 'F', name: 'Status', options: [{ id: 'o1', name: 'בעבודה' }] }, {}] } }),
    { projectId: 'PVT', fields: { Status: { id: 'F', options: { 'בעבודה': 'o1' } } } })
})

test('קריאה טרייה בכל פעם (בלי המטמון של דקה), בטוקן הקריאה', async () => {
  const { impl, calls } = fakeFetch(() => ({ body: { data: { repository: { issue: null } } } }))
  const gh = createActionsGithub({ readToken: 'read-tok', writeToken: 'write-tok', fetchImpl: impl })
  await gh.loadIssueState('otzaria', 1)
  await gh.loadIssueState('otzaria', 1)
  assert.equal(calls.length, 2)
  assert.equal(calls[0].init.headers.Authorization, 'Bearer read-tok')
})

test('permission: role_name; 404 — אין', async () => {
  const { impl } = fakeFetch((url) => (url.includes('/dev-a/') ? { body: { permission: 'write', role_name: 'maintain' } } : { status: 404, body: {} }))
  const gh = createActionsGithub({ readToken: 'r', fetchImpl: impl })
  assert.equal(await gh.permission('otzaria', 'dev-a'), 'maintain')
  assert.equal(await gh.permission('otzaria', 'dev-b'), null)
})

test('execute: בטוקן הכתיבה, לפי הסדר, עם מזהה מצעד קודם; בלי טוקן כתיבה — נכשל בלי לשלוח', async () => {
  const { impl, calls } = fakeFetch((url, init) => {
    const q = init.body ? JSON.parse(init.body).query || '' : ''
    return q.includes('addProjectV2ItemById') ? { body: { data: { addProjectV2ItemById: { item: { id: 'NEW_ITEM' } } } } } : { body: { data: { update: { id: 'NEW_ITEM' } } } }
  })
  const gh = createActionsGithub({ readToken: 'r', writeToken: 'w', fetchImpl: impl })
  const done = await gh.execute([
    { kind: 'graphql', id: 'add-item', description: 'add', query: 'mutation{addProjectV2ItemById}', variables: { projectId: 'P', contentId: 'I' } },
    { kind: 'graphql', description: 'set', query: 'mutation{update}', variables: { itemId: { fromStep: 'add-item', path: 'addProjectV2ItemById.item.id' } } },
    { kind: 'rest', method: 'DELETE', path: '/repos/Otzaria/otzaria/issues/1/labels/bug', description: 'del' },
    { kind: 'site', description: 'site step — לא נשלח ל-GitHub' },
  ])
  assert.deepEqual(done, ['add', 'set', 'del'])
  assert.equal(calls.length, 3)
  assert.ok(calls.every((c) => c.init.headers.Authorization === 'Bearer w'))
  assert.equal(calls[1].body.variables.itemId, 'NEW_ITEM')
  assert.equal(calls[2].init.method, 'DELETE')

  const none = fakeFetch(() => ({ body: {} }))
  const ro = createActionsGithub({ readToken: 'r', writeToken: null, fetchImpl: none.impl })
  await assert.rejects(ro.execute([{ kind: 'rest', method: 'POST', path: '/x', description: 'x' }]), (e) => e.kind === 'auth')
  assert.equal(none.calls.length, 0)
})

test('execute: שגיאה של GitHub בכתיבה נזרקת ולא נשלחת שוב', async () => {
  const { impl, calls } = fakeFetch(() => ({ status: 502, body: { message: 'bad' } }))
  const gh = createActionsGithub({ readToken: 'r', writeToken: 'w', fetchImpl: impl })
  await assert.rejects(gh.execute([{ kind: 'rest', method: 'POST', path: '/x', body: {}, description: 'x' }]), (e) => e.status === 502)
  assert.equal(calls.length, 1, 'אין ניסיון חוזר לכתיבה')
})

test('action state fails closed for truncated connections, including an app-origin label beyond the first page', () => {
  for (const key of ['labels', 'assignees', 'projectItems', 'issueFieldValues']) {
    assert.throws(() => issueStateFromNode({ id: 'I', [key]: { nodes: [], pageInfo: { hasNextPage: true } } }), /safe action limit/)
  }
})

test('an ignored assignee or malformed successful write response is not reported as done', async () => {
  const ignored = fakeFetch(() => ({ body: { assignees: [] } }))
  const gh = createActionsGithub({ readToken: 'r', writeToken: 'w', fetchImpl: ignored.impl })
  await assert.rejects(gh.execute([{ kind: 'rest', method: 'POST', path: '/x', body: { assignees: ['someone'] }, verifyAssignee: 'someone' }]), /did not assign/)
  let calls = 0
  const broken = createActionsGithub({ readToken: 'r', writeToken: 'w', fetchImpl: async () => {
    calls += 1
    return { ok: true, status: 200, text: async () => '<html>error</html>' }
  } })
  await assert.rejects(broken.execute([{ kind: 'rest', method: 'POST', path: '/x' }]), /invalid JSON/)
  assert.equal(calls, 1, 'writes never retry automatically')
})


test('a missing GraphQL mutation payload cannot be reported as successful', async () => {
  const { impl, calls } = fakeFetch(() => ({ body: { data: { transferIssue: null } } }))
  const gh = createActionsGithub({ readToken: 'r', writeToken: 'w', fetchImpl: impl })
  await assert.rejects(gh.execute([{ kind: 'graphql', query: 'mutation{transferIssue{issue{url}}}', variables: {} }]), /mutation returned no result/)
  assert.equal(calls.length, 1)
})

test('loginForId: login נוכחי לפי id; 404 / id לא תואם / login פגום — null; שגיאת שרת נזרקת', async () => {
  const mk = (res) => createActionsGithub({ readToken: 'r', fetchImpl: async () => res })
  const json = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
  assert.equal(await mk(json(200, { id: 7, login: 'new-name' })).loginForId(7), 'new-name')
  assert.equal(await mk(json(404, { message: 'Not Found' })).loginForId(7), null)
  assert.equal(await mk(json(200, { id: 8, login: 'other' })).loginForId(7), null)
  assert.equal(await mk(json(200, { id: 7, login: 'bad login!' })).loginForId(7), null)
  assert.equal(await mk(json(200, { id: 7, login: 'x' })).loginForId('7'), null)
  await assert.rejects(() => mk(json(500, {})).loginForId(7))
})

test('execute: שגיאה אחרי צעד מוצלח מסומנת stepsDone (כתיבה חלקית)', async () => {
  let n = 0
  const gh = createActionsGithub({ readToken: 'r', writeToken: 'w', fetchImpl: async () => (++n === 1 ? new Response('{"a":1}', { status: 200 }) : new Response('{"message":"no"}', { status: 422 })) })
  const steps = [1, 2].map((i) => ({ kind: 'rest', method: 'POST', path: `/x/${i}`, body: {}, description: `s${i}` }))
  await assert.rejects(() => gh.execute(steps), (e) => e.stepsDone === 1 && e.status === 422)
})
