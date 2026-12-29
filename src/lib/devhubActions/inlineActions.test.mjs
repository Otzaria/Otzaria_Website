/**
 * הפעולות שנוספו לחבילת #330 עבור הניהול הישיר: סוג, Effort, Milestone, שיוך ללוח וקישור הפניה. GitHub מדומה — אין רשת ואין כתיבה.
 * Effort נכשל סגור כל עוד מזהי האפשרויות לא הוגדרו. הרצה: node --test src/lib/devhubActions/inlineActions.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { handleDevhubAction } from './handler.js'
import { ACTION_IDS } from './definitions.js'
import { actionFlagName } from './flags.js'
import { effortOptionsFromNode, issueStateFromNode } from './github.js'

const ENV = { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_ACTIONS_ENABLED: '1', NEXTAUTH_URL: 'https://otzaria.org', ...Object.fromEntries(ACTION_IDS.map((id) => [actionFlagName(id), '1'])) }
const req = () => new Request('https://otzaria.org/api/developers/actions', { method: 'POST', headers: { origin: 'https://otzaria.org', 'sec-fetch-site': 'same-origin' } })

function deps(state = {}) {
  const calls = { execute: [] }
  return {
    calls,
    env: ENV,
    getSession: async () => ({ user: { id: 'u1' } }),
    loadUser: async () => ({ role: 'developer' }),
    getIdentity: async () => ({ id: 1, login: 'dev-a' }),
    github: {
      async loadIssueState() { return { issueId: 'I_1', number: 5, repo: 'otzaria', repoOwner: 'Otzaria', state: 'OPEN', labels: [], assignees: [], projectItemId: null, status: null, area: null, priority: null, effort: null, issueType: 'Bug', milestoneNumber: 4, ...state } },
      async loginForId() { return 'dev-a' },
      async permission() { return 'triage' },
      async projectMeta() { return { projectId: 'PVT_1', fields: {} } },
      async execute(steps) { calls.execute.push(steps); return steps.map((s) => s.description) },
    },
    logger: { info() {}, warn() {} },
  }
}
const run = (d, body) => handleDevhubAction({ request: req(), body: { repo: 'otzaria', number: 5, dryRun: true, idempotencyKey: 'key-12345678', ...body } }, d)

test('set-issue-type: תוכנית PATCH עם type; שינוי בידי אחר — 409; ערך לא מוכר — 400; כבר כזה — noop', async () => {
  const ok = await run(deps(), { action: 'set-issue-type', value: 'Feature', expected: 'Bug' })
  assert.equal(ok.body.result, 'dry-run')
  assert.deepEqual([ok.body.plan[0].method, ok.body.plan[0].path, ok.body.plan[0].body], ['PATCH', '/repos/Otzaria/otzaria/issues/5', { type: 'Feature' }])
  assert.equal((await run(deps(), { action: 'set-issue-type', value: 'Feature', expected: 'Task' })).status, 409)
  assert.equal((await run(deps(), { action: 'set-issue-type', value: 'Epic', expected: 'Bug' })).status, 400)
  assert.equal((await run(deps(), { action: 'set-issue-type', value: 'Bug', expected: 'Bug' })).body.result, 'noop')
})

test('set-milestone: מספר או null (הסרה); expected חייב להתאים למצב הנוכחי', async () => {
  const set = await run(deps(), { action: 'set-milestone', value: 7, expected: 4 })
  assert.deepEqual(set.body.plan[0].body, { milestone: 7 })
  const clear = await run(deps(), { action: 'set-milestone', value: null, expected: 4 })
  assert.deepEqual(clear.body.plan[0].body, { milestone: null })
  assert.equal((await run(deps(), { action: 'set-milestone', value: 7, expected: 9 })).status, 409)
  assert.equal((await run(deps(), { action: 'set-milestone', value: 'x', expected: 4 })).status, 400)
})

test('add-to-project: מוסיף ללוח רק כשלא שם; כבר בלוח — noop', async () => {
  const add = await run(deps(), { action: 'add-to-project', expected: null })
  assert.match(add.body.plan[0].query, /addProjectV2ItemById/)
  assert.deepEqual(add.body.plan[0].variables, { projectId: 'PVT_1', contentId: 'I_1' })
  assert.equal((await run(deps({ projectItemId: 'PVTI_1' }), { action: 'add-to-project', expected: 'in-project' })).body.result, 'noop')
  assert.equal((await run(deps({ projectItemId: 'PVTI_1' }), { action: 'add-to-project', expected: null })).status, 409)
})

test('link-reference: תגובה עם ההפניה; הפניה לא תקינה / לעצמו / expected לא null — 400; ביצוע בכתיבה אמיתית מוגבל ל-dry-run בלי טוקן', async () => {
  const ok = await run(deps(), { action: 'link-reference', reference: 'otzaria-library#12', expected: null })
  assert.equal(ok.body.result, 'dry-run')
  assert.match(ok.body.plan[0].body.body, /Otzaria\/otzaria-library#12/)
  assert.match(ok.body.plan[0].body.body, /@dev-a/)
  for (const b of [{ reference: 'nope' }, { reference: 'otzaria#5' }, { reference: 'x#1', expected: 'y' }]) {
    assert.equal((await run(deps(), { action: 'link-reference', expected: null, ...b })).status, 400, JSON.stringify(b))
  }
})

test('link-reference: מאגר היעד שהמבצע לא רואה — 404 בלי לחשוף קיום, ונשלח דבר; מאגר גלוי — עובר', async () => {
  const d = deps()
  d.github.permission = async (repo) => (repo === 'secret-plan' ? null : 'triage')
  const hidden = await run(d, { action: 'link-reference', reference: 'secret-plan#3', expected: null })
  assert.deepEqual([hidden.status, hidden.body.error], [404, 'issue_not_found'])
  assert.ok(!JSON.stringify(hidden.body).includes('secret-plan'))
  assert.equal(d.calls.execute.length, 0)
  assert.equal((await run(d, { action: 'link-reference', reference: 'otzaria-library#12', expected: null })).body.result, 'dry-run')
})

test('set-effort נכשל סגור: מזהי האפשרויות לא הוגדרו — 502 effort_meta בעברית, ולא נשלח דבר', async () => {
  const d = deps({ effort: 'S' })
  const r = await run(d, { action: 'set-effort', value: 'L', expected: 'S' })
  assert.deepEqual([r.status, r.body.error], [502, 'effort_meta'])
  assert.match(r.body.message, /Effort/)
  assert.equal(d.calls.execute.length, 0)
  assert.equal((await run(deps(), { action: 'set-effort', value: 'HUGE', expected: null })).status, 400)
})

test('set-effort reads the exact option ID from GitHub and previews a valid write', async () => {
  const d = deps({ effort: 'S' })
  d.github.issueFieldOptions = async () => ({ S: 'IFSSO_testS', L: 'IFSSO_testL' })
  const result = await run(d, { action: 'set-effort', value: 'L', expected: 'S' })
  assert.equal(result.status, 200)
  assert.equal(result.body.result, 'dry-run')
  assert.deepEqual(result.body.plan[0].variables, {
    issueId: 'I_1', fieldId: 'IFSS_kgDOAj0-KQ', optionId: 'IFSSO_testL',
  })
  assert.equal(d.calls.execute.length, 0)
})

test('Effort field options fail closed for wrong field, malformed IDs and duplicates', () => {
  const valid = { id: 'IFSS_kgDOAj0-KQ', name: 'Effort', options: [{ name: 'S', id: 'IFSSO_testS' }, { name: 'M', id: 'IFSSO_testM' }] }
  assert.deepEqual({ ...effortOptionsFromNode(valid) }, { S: 'IFSSO_testS', M: 'IFSSO_testM' })
  assert.equal(effortOptionsFromNode({ ...valid, id: 'IFSS_other' }), null)
  assert.equal(effortOptionsFromNode({ ...valid, name: 'Priority' }), null)
  assert.equal(effortOptionsFromNode({ ...valid, options: [{ name: 'S', id: 'bad' }] }), null)
  assert.equal(effortOptionsFromNode({ ...valid, options: [valid.options[0], valid.options[0]] }), null)
})

test('מצב ה-issue כולל Effort, סוג ו-Milestone מ-GitHub', () => {
  const s = issueStateFromNode({
    id: 'I', number: 3, state: 'OPEN', updatedAt: 'u', repository: { name: 'otzaria' }, labels: { nodes: [] }, assignees: { nodes: [] }, projectItems: { nodes: [] },
    issueType: { name: 'Task' }, milestone: { number: 9 }, issueFieldValues: { nodes: [{ name: 'XL', field: { id: 'F', name: 'Effort' } }] },
  })
  assert.deepEqual([s.effort, s.issueType, s.milestoneNumber], ['XL', 'Task', 9])
})
