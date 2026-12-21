/**
 * הקשחת חבילת הפעולות (Phase 7, J): תוויות מערכת שאינן ניתנות לעריכה מהאתר (הסרתן עוקפת את השער הקשיח של ההעברה),
 * התוויות . ו-.. (קטעי נתיב), טוקן כתיבה זהה לטוקן הקריאה, ויומן שאינו מקבל גוף גולמי ואינו מכיל טוקנים.
 * GitHub מדומה — אין רשת. הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as definitions from './definitions.js'
import { ACTIONS, ACTION_IDS } from './definitions.js'
import { actionFlagName, actionsWriteToken } from './flags.js'
import { handleDevhubAction } from './handler.js'

const ALL_ON = {
  DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_ACTIONS_ENABLED: '1', NEXTAUTH_URL: 'https://otzaria.org',
  ...Object.fromEntries(ACTION_IDS.map((id) => [actionFlagName(id), '1'])),
}
const req = () => new Request('https://otzaria.org/api/developers/actions', { method: 'POST', headers: { origin: 'https://otzaria.org', 'sec-fetch-site': 'same-origin' } })

function fakeGithub({ labels = ['bug'], executeError = null } = {}) {
  const calls = { execute: [], loads: 0 }
  return {
    calls,
    async loginForId() { return 'dev-a' },
    async loadIssueState() { calls.loads += 1; return { issueId: 'I_1', number: 5, repo: 'otzaria', state: 'OPEN', updatedAt: 't', labels, assignees: [], projectItemId: null, status: null, area: null, priority: null } },
    async permission() { return 'triage' },
    async repositoryId() { return null },
    async projectMeta() { return null },
    async execute(steps) { calls.execute.push(steps); if (executeError) throw executeError; return steps.map((s) => s.description) },
  }
}

function deps(over = {}) {
  const logs = []
  return {
    env: { ...ALL_ON, ...(over.env || {}) },
    getSession: async () => ({ user: { id: 'u1' } }),
    loadUser: async () => ({ _id: 'u1', role: 'developer' }),
    getIdentity: async () => ({ id: 1 }),
    github: over.github || fakeGithub(),
    idempotency: over.idempotency,
    logger: { info: (...a) => logs.push(['info', ...a]), warn: (...a) => logs.push(['warn', ...a]) },
    logs,
  }
}

const labelsBody = (over = {}) => ({ action: 'set-labels', repo: 'otzaria', number: 5, expected: ['bug'], add: ['help wanted'], remove: [], idempotencyKey: 'labels-key-0001', dryRun: true, ...over })

// ===== תוויות מערכת =====

test('PROTECTED_LABELS: from-app ו-auto-report', () => {
  assert.deepEqual([...(definitions.PROTECTED_LABELS || [])], ['from-app', 'auto-report'])
})

for (const label of ['from-app', 'auto-report', 'From-App', ' AUTO-REPORT ']) {
  test(`set-labels: הוספת "${label}" נדחית באימות`, () => {
    const v = ACTIONS['set-labels'].validate({ repo: 'otzaria', number: 5, expected: ['bug', 'from-app'], add: [label], remove: [] })
    assert.match(v.error || '', /תוויות מערכת/)
  })
  test(`set-labels: הסרת "${label}" נדחית באימות`, () => {
    const v = ACTIONS['set-labels'].validate({ repo: 'otzaria', number: 5, expected: ['bug', 'from-app', 'auto-report'], add: [], remove: [label] })
    assert.match(v.error || '', /תוויות מערכת/)
  })
}

test('handler: הסרת from-app מהאתר — 400 ולא נשלח דבר ל-GitHub (השער הקשיח של ההעברה נשען על התווית)', async () => {
  const d = deps({ github: fakeGithub({ labels: ['bug', 'from-app'] }), env: { DEVELOPER_HUB_ACTIONS_DRY_RUN: '0', GITHUB_DEVHUB_ACTIONS_TOKEN: 'w' } })
  const res = await handleDevhubAction({ request: req(), body: labelsBody({ expected: ['bug', 'from-app'], add: [], remove: ['from-app'], dryRun: false }) }, d)
  assert.equal(res.status, 400)
  assert.equal(res.body.error, 'invalid_input')
  assert.equal(d.github.calls.execute.length, 0)
  assert.equal(d.github.calls.loads, 0)
})

test('תווית רגילה עדיין עוברת', () => {
  const v = ACTIONS['set-labels'].validate({ repo: 'otzaria', number: 5, expected: ['bug'], add: ['help wanted'], remove: ['bug'] })
  assert.equal(v.error, undefined)
})

// ===== . ו-.. =====

for (const bad of ['.', '..']) {
  test(`set-labels: התווית "${bad}" נדחית (קטע נתיב ב-DELETE .../labels/<name>)`, () => {
    assert.match(ACTIONS['set-labels'].validate({ repo: 'otzaria', number: 5, expected: ['bug'], add: [], remove: [bad] }).error || '', /תווית|תוויות/)
    assert.match(ACTIONS['set-labels'].validate({ repo: 'otzaria', number: 5, expected: ['bug'], add: [bad], remove: [] }).error || '', /תווית|תוויות/)
    assert.match(ACTIONS['set-labels'].validate({ repo: 'otzaria', number: 5, expected: [bad], add: ['x'], remove: [] }).error || '', /תווית|תוויות/)
  })
}

test('תוויות שרק מכילות נקודות עדיין חוקיות (v1.2, ...x)', () => {
  assert.equal(ACTIONS['set-labels'].validate({ repo: 'otzaria', number: 5, expected: [], add: ['v1.2', '...x', 'a.b'], remove: [] }).error, undefined)
})

// ===== טוקן כתיבה =====

test('actionsWriteToken: זהה לטוקן הקריאה — מתעלמים (dry-run בלבד)', () => {
  assert.equal(actionsWriteToken({ GITHUB_DEVHUB_TOKEN: 'same', GITHUB_DEVHUB_ACTIONS_TOKEN: 'same' }), null)
  assert.equal(actionsWriteToken({ GITHUB_DEVHUB_TOKEN: ' same ', GITHUB_DEVHUB_ACTIONS_TOKEN: 'same' }), null)
})

test('actionsWriteToken: טוקן נפרד נשמר; בלי טוקן קריאה או בלי טוקן כתיבה — כמו קודם', () => {
  assert.equal(actionsWriteToken({ GITHUB_DEVHUB_TOKEN: 'r', GITHUB_DEVHUB_ACTIONS_TOKEN: 'w' }), 'w')
  assert.equal(actionsWriteToken({ GITHUB_DEVHUB_ACTIONS_TOKEN: 'w' }), 'w')
  assert.equal(actionsWriteToken({ GITHUB_DEVHUB_TOKEN: 'r' }), null)
  assert.equal(actionsWriteToken({}), null)
})

test('handler: טוקן כתיבה זהה לטוקן הקריאה, גם כש-dry-run כבוי — תוכנית בלבד, בלי כתיבה', async () => {
  const d = deps({ env: { DEVELOPER_HUB_ACTIONS_DRY_RUN: '0', GITHUB_DEVHUB_TOKEN: 'same', GITHUB_DEVHUB_ACTIONS_TOKEN: 'same' } })
  const res = await handleDevhubAction({ request: req(), body: labelsBody({ dryRun: false }) }, d)
  assert.equal(res.status, 200)
  assert.equal(res.body.result, 'dry-run')
  assert.equal(d.github.calls.execute.length, 0)
})

// ===== יומן =====

test('יומן: שדות הגוף הגולמיים נחתכים או מושמטים (action ארוך, repo/number/reportId מסוג לא צפוי)', async () => {
  const saved = []
  const d = deps({ env: { DEVELOPER_HUB_ACTIONS_DRY_RUN: '1' } })
  d.audit = { write: async (e) => { saved.push(e) } }
  await handleDevhubAction({ request: req(), body: { action: 'x'.repeat(5000), repo: { nested: 'y'.repeat(5000) }, number: 'z'.repeat(5000), reportId: ['a'] } }, d)
  await handleDevhubAction({ request: req(), body: { action: { a: 'b'.repeat(5000) } } }, d)
  assert.equal(saved.length, 2)
  assert.ok(String(saved[0].action).length <= 100, `action באורך ${String(saved[0].action).length}`)
  assert.equal(saved[0].repo, null)
  assert.equal(saved[0].number, null)
  assert.equal(saved[0].reportId, null)
  assert.equal(saved[1].action, null)
  for (const e of saved) assert.ok(JSON.stringify(e).length < 2000)
})

test('יומן: טוקנים בהודעת שגיאה של GitHub מוסתרים — ביומן השרת וב-DB', async () => {
  const secret = ['ghp', 'ABCDEF1234567890abcdef'].join('_')
  const err = Object.assign(new Error(`bad credentials: Bearer ${secret} and github_pat_11AAAA22BBBB33cc rejected, token ${secret}`), { status: 401, kind: 'auth' })
  const gh = fakeGithub({ executeError: err })
  const d = deps({ github: gh, env: { DEVELOPER_HUB_ACTIONS_DRY_RUN: '0', GITHUB_DEVHUB_ACTIONS_TOKEN: 'w', GITHUB_DEVHUB_TOKEN: 'r' }, idempotency: undefined })
  const saved = []
  d.audit = { write: async (e) => { saved.push(e) } }
  const res = await handleDevhubAction({ request: req(), body: labelsBody({ dryRun: false }) }, d)
  assert.ok(res.status >= 400, `סטטוס ${res.status}`)
  const text = JSON.stringify([d.logs, saved, res.body])
  assert.ok(d.logs.some((l) => String(l[2]).includes('githubError')), 'השגיאה נרשמה')
  assert.doesNotMatch(text, /ghp_|github_pat_|Bearer\s+\S{6}/)
  assert.match(text, /\[redacted\]/)
})
