/**
 * הפעולה unassign (שחרור משימה) בחבילת הפעולות של #330: הסרת שיוך אחד בלבד, עם זיהוי שינוי, הרשאה ו-dry-run.
 * GitHub מדומה — אין רשת ואין כתיבה אמיתית. הרצה: node --test src/lib/devhub/automation/unassignAction.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ACTIONS, ACTION_IDS } from '../../devhubActions/definitions.js'
import { ACTION_FORMS, buildActionBody } from '../../devhubActions/form.js'
import { handleDevhubAction } from '../../devhubActions/handler.js'
import { actionFlagName } from '../../devhubActions/flags.js'

const ENV = { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_ACTIONS_ENABLED: '1', NEXTAUTH_URL: 'https://otzaria.org', ...Object.fromEntries(ACTION_IDS.map((id) => [actionFlagName(id), '1'])) }
const req = () => new Request('https://otzaria.org/api/developers/actions', { method: 'POST', headers: { origin: 'https://otzaria.org', 'sec-fetch-site': 'same-origin' } })
const BODY = { action: 'unassign', repo: 'otzaria', number: 5, assignee: 'dev-a', expected: ['dev-a', 'dev-b'], idempotencyKey: 'unassign-key-1' }

function deps(state = {}) {
  const executed = []
  return {
    executed,
    env: ENV,
    getSession: async () => ({ user: { id: 'u1' } }),
    loadUser: async () => ({ role: 'developer' }),
    getIdentity: async () => ({ id: 1, login: 'maint' }),
    github: {
      async loadIssueState() { return { issueId: 'I_1', number: 5, repo: 'otzaria', repoOwner: 'Otzaria', state: 'OPEN', labels: [], assignees: ['dev-a', 'dev-b'], status: null, area: null, priority: null, projectItemId: null, ...state } },
      async loginForId() { return 'maint' },
      async permission() { return 'triage' },
      async repositoryId() { return null },
      async projectMeta() { return null },
      async execute(steps) { executed.push(steps); return steps.map((s) => s.description) },
    },
    logger: { info() {}, warn() {} },
  }
}

test('unassign: הפעולה קיימת, מסירה רק את המשויך שנבחר ונכללת בטופס', () => {
  assert.ok(ACTION_IDS.includes('unassign'))
  assert.ok(ACTION_FORMS.unassign)
  const v = ACTIONS.unassign.validate(BODY)
  assert.equal(v.error, undefined)
  const steps = ACTIONS.unassign.plan({ assignees: ['dev-a', 'dev-b'] }, v, { org: 'Otzaria' })
  assert.deepEqual(steps.map((s) => [s.method, s.path, s.body]), [['DELETE', '/repos/Otzaria/otzaria/issues/5/assignees', { assignees: ['dev-a'] }]])
  assert.deepEqual(ACTIONS.unassign.desired(v, { assignees: ['dev-a', 'dev-b'] }), ['dev-b'])
  assert.equal(buildActionBody({ action: 'unassign', repo: 'otzaria', number: '5', assignee: 'dev-a', expectedValue: 'dev-a, dev-b' }, { dryRun: true, idempotencyKey: 'k' }).assignee, 'dev-a')
})

test('unassign דרך ה-handler: dry-run כברירת מחדל, expected שונה — 409, משויך שכבר הוסר — noop', async () => {
  const d = deps()
  const dry = await handleDevhubAction({ request: req(), body: BODY }, d)
  assert.equal(dry.status, 200)
  assert.equal(dry.body.result, 'dry-run')
  assert.equal(d.executed.length, 0)
  const stale = await handleDevhubAction({ request: req(), body: { ...BODY, expected: ['dev-a'] } }, deps())
  assert.equal(stale.status, 409)
  assert.equal(stale.body.error, 'conflict')
  const gone = await handleDevhubAction({ request: req(), body: { ...BODY, assignee: 'dev-c' } }, deps())
  assert.equal(gone.body.result, 'noop')
})
