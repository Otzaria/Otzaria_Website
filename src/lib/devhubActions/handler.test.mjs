/**
 * חבילת הפעולות (handler.js + definitions.js): מתגים כבויים, CSRF, הרשאות (תפקיד, חשבון מקושר, הרשאת GitHub
 * במאגר וביעד), זיהוי שינוי בידי מישהו אחר, noop, dry-run, idempotency ויומן. GitHub מדומה לגמרי — אין רשת
 * ואין שום כתיבה אמיתית. הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createIdempotencyStore, handleDevhubAction } from './handler.js'
import { ACTION_IDS, permissionAtLeast } from './definitions.js'
import { actionFlagName } from './flags.js'

const ALL_ON = {
  DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_ACTIONS_ENABLED: '1', NEXTAUTH_URL: 'https://otzaria.org',
  ...Object.fromEntries(ACTION_IDS.map((id) => [actionFlagName(id), '1'])),
}

const req = (headers = { origin: 'https://otzaria.org', 'sec-fetch-site': 'same-origin' }) => new Request('https://otzaria.org/api/developers/actions', { method: 'POST', headers })

const PROJECT = {
  projectId: 'PVT_1',
  fields: {
    Status: { id: 'F_STATUS', options: { 'ממתין לסיווג': 'S0', 'מוכן לטיפול': 'S2' } },
    'תחום': { id: 'F_AREA', options: { PDF: 'A_PDF', 'חיפוש': 'A_SEARCH' } },
  },
}

function fakeGithub({ state = {}, perms = { otzaria: 'triage' }, repoIds = { 'otzaria-library': 'R_LIB' }, logins = { 1: 'dev-a' } } = {}) {
  const calls = { execute: [], loads: 0, perms: [], loginLookups: [] }
  const issue = { issueId: 'I_1', number: 5, repo: 'otzaria', state: 'OPEN', updatedAt: 't', labels: ['bug'], assignees: [], projectItemId: 'PVTI_1', status: 'ממתין לסיווג', area: 'PDF', priority: null, ...state }
  return {
    calls,
    async loginForId(id) { calls.loginLookups.push(id); return logins[id] ?? null },
    async loadIssueState() { calls.loads += 1; return issue },
    async permission(repo, login) { calls.perms.push([repo, login]); return perms[repo] ?? null },
    async repositoryId(name) { return repoIds[name] ?? null },
    async projectMeta() { return PROJECT },
    async execute(steps) { calls.execute.push(steps); return steps.map((s) => s.description) },
  }
}

function deps(over = {}) {
  const logs = []
  return {
    env: { ...ALL_ON, ...(over.env || {}) },
    getSession: async () => ('session' in over ? over.session : { user: { id: 'u1' } }),
    loadUser: async () => ('user' in over ? over.user : { _id: 'u1', role: 'developer' }),
    getIdentity: async () => ('identity' in over ? over.identity : { id: 1, login: 'dev-a' }),
    github: 'github' in over ? over.github : fakeGithub(),
    reports: over.reports,
    transferPilot: over.transferPilot,
    idempotency: over.idempotency,
    logger: { info: (...a) => logs.push(['info', ...a]), warn: (...a) => logs.push(['warn', ...a]) },
    logs,
  }
}

const AREA = { idempotencyKey: 'area-request-key', action: 'set-area', repo: 'otzaria', number: 5, value: 'חיפוש', expected: 'PDF' }

test('מתג ראשי כבוי (גם כשכל השאר דלוק) — 404, בלי session ובלי GitHub', async () => {
  const d = deps({ env: { DEVELOPER_HUB_ACTIONS_ENABLED: '0' } })
  let sessionCalled = false
  d.getSession = async () => { sessionCalled = true }
  assert.equal((await handleDevhubAction({ request: req(), body: AREA }, d)).status, 404)
  const d2 = deps({ env: { DEVELOPER_HUB_ENABLED: '' } })
  assert.equal((await handleDevhubAction({ request: req(), body: AREA }, d2)).status, 404, 'גם כשהאזור כולו כבוי')
  assert.equal(sessionCalled, false)
  assert.equal(d.github.calls.loads, 0)
})

test('מתג הפעולה כבוי — 403 action_disabled, בלי פנייה ל-GitHub', async () => {
  const d = deps({ env: { [actionFlagName('set-area')]: '' } })
  const r = await handleDevhubAction({ request: req(), body: AREA }, d)
  assert.equal(r.status, 403)
  assert.equal(r.body.error, 'action_disabled')
  assert.equal(d.github.calls.loads, 0)
})

test('CSRF: בקשה מאתר אחר / בלי Origin — 403 לפני כל דבר אחר', async () => {
  for (const headers of [{ origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }, { origin: 'https://evil.example' }, {}]) {
    const d = deps()
    const r = await handleDevhubAction({ request: req(headers), body: AREA }, d)
    assert.equal(r.status, 403)
    assert.equal(r.body.error, 'csrf_rejected')
    assert.equal(d.github.calls.loads, 0)
  }
})

test('בלי session — 401; תפקיד שאינו מפתח/מנהל כללי (לפי ה-DB) — 403', async () => {
  assert.equal((await handleDevhubAction({ request: req(), body: AREA }, deps({ session: null }))).status, 401)
  for (const user of [{ role: 'user' }, { role: 'admin_books' }, { role: 'admin_plugins' }]) {
    const d = deps({ user })
    const r = await handleDevhubAction({ request: req(), body: AREA }, d)
    assert.equal(r.status, 403)
    assert.equal(r.body.error, 'forbidden_role')
    assert.equal(d.github.calls.loads, 0)
  }
  assert.equal((await handleDevhubAction({ request: req(), body: AREA }, deps({ user: { role: 'admin' } }))).status, 200)
})

test('בלי חשבון GitHub מקושר — 403 github_not_linked, גם למפתח', async () => {
  const d = deps({ identity: null })
  const r = await handleDevhubAction({ request: req(), body: AREA }, d)
  assert.equal(r.status, 403)
  assert.equal(r.body.error, 'github_not_linked')
  assert.equal(d.github.calls.loads, 0)
})

test('הרשאת GitHub במאגר: read / אין — 403; triage מספיק לתחום; העברה דורשת write גם ביעד', async () => {
  for (const perm of [null, 'read']) {
    const d = deps({ github: fakeGithub({ perms: { otzaria: perm } }) })
    const r = await handleDevhubAction({ request: req(), body: AREA }, d)
    assert.equal(r.status, 403)
    assert.equal(r.body.error, 'github_permission')
    assert.equal(d.github.calls.execute.length, 0)
  }
  const transfer = { action: 'approve-transfer', repo: 'otzaria', number: 5, targetRepo: 'otzaria-library', expected: 'otzaria' }
  const noTarget = deps({ github: fakeGithub({ perms: { otzaria: 'write', 'otzaria-library': 'triage' } }) })
  const r = await handleDevhubAction({ request: req(), body: transfer }, noTarget)
  assert.equal(r.status, 403)
  assert.equal(r.body.repo, 'otzaria-library', 'נבדקה ההרשאה במאגר היעד')
  const triageOnly = deps({ github: fakeGithub({ perms: { otzaria: 'triage', 'otzaria-library': 'write' } }) })
  assert.equal((await handleDevhubAction({ request: req(), body: transfer }, triageOnly)).status, 403, 'triage במקור אינו מספיק להעברה')
  const ok = deps({ github: fakeGithub({ perms: { otzaria: 'admin', 'otzaria-library': 'maintain' } }) })
  const okRes = await handleDevhubAction({ request: req(), body: transfer }, ok)
  assert.equal(okRes.status, 200)
  assert.equal(okRes.body.plan[0].variables.repositoryId, 'R_LIB')
  assert.deepEqual(ok.github.calls.perms, [['otzaria', 'dev-a'], ['otzaria-library', 'dev-a']])
})

test('permissionAtLeast', () => {
  assert.ok(permissionAtLeast('admin', 'write'))
  assert.ok(permissionAtLeast('triage', 'triage'))
  assert.ok(!permissionAtLeast('read', 'triage'))
  assert.ok(!permissionAtLeast(null, 'read'))
  assert.ok(!permissionAtLeast('none', 'read'))
})

test('שינוי בידי מישהו אחר: expected שונה מהמצב ב-GitHub — 409 עם הערך הנוכחי, בלי כתיבה', async () => {
  const d = deps({ env: { DEVELOPER_HUB_ACTIONS_DRY_RUN: '0', GITHUB_DEVHUB_ACTIONS_TOKEN: 'w' }, github: fakeGithub({ state: { area: 'OCR' } }) })
  const r = await handleDevhubAction({ request: req(), body: AREA }, d)
  assert.equal(r.status, 409)
  assert.equal(r.body.error, 'conflict')
  assert.equal(r.body.current, 'OCR')
  assert.match(r.body.message, /מישהו אחר/)
  assert.equal(d.github.calls.execute.length, 0)

  const labels = deps({ github: fakeGithub({ state: { labels: ['bug', 'PDF'] } }) })
  const r2 = await handleDevhubAction({ request: req(), body: { action: 'set-labels', repo: 'otzaria', number: 5, add: ['search'], expected: ['bug'] } }, labels)
  assert.equal(r2.status, 409)
})

test('כבר בערך הרצוי — noop בלי כתיבה', async () => {
  const d = deps({ env: { DEVELOPER_HUB_ACTIONS_DRY_RUN: '0', GITHUB_DEVHUB_ACTIONS_TOKEN: 'w' }, github: fakeGithub({ state: { area: 'חיפוש' } }) })
  const r = await handleDevhubAction({ request: req(), body: { ...AREA, expected: 'חיפוש' } }, d)
  assert.equal(r.body.result, 'noop')
  assert.equal(d.github.calls.execute.length, 0)
})

test('dry-run כברירת מחדל: התוכנית המדויקת (mutation, מזהי שדה ואפשרות) בלי לשלוח', async () => {
  const d = deps({ env: { GITHUB_DEVHUB_ACTIONS_TOKEN: 'w' } })
  const r = await handleDevhubAction({ request: req(), body: AREA }, d)
  assert.equal(r.status, 200)
  assert.equal(r.body.result, 'dry-run')
  assert.equal(d.github.calls.execute.length, 0)
  assert.equal(r.body.plan.length, 1)
  assert.match(r.body.plan[0].query, /updateProjectV2ItemFieldValue/)
  assert.deepEqual(r.body.plan[0].variables, { projectId: 'PVT_1', itemId: 'PVTI_1', fieldId: 'F_AREA', optionId: 'A_SEARCH' })
})

test('dry-run נשמר גם כשכובה במתג — אם אין טוקן כתיבה; וגם לפי בקשה (dryRun:true)', async () => {
  const noToken = deps({ env: { DEVELOPER_HUB_ACTIONS_DRY_RUN: '0' } })
  assert.equal((await handleDevhubAction({ request: req(), body: AREA }, noToken)).body.result, 'dry-run')
  const asked = deps({ env: { DEVELOPER_HUB_ACTIONS_DRY_RUN: '0', GITHUB_DEVHUB_ACTIONS_TOKEN: 'w' } })
  assert.equal((await handleDevhubAction({ request: req(), body: { ...AREA, dryRun: true } }, asked)).body.result, 'dry-run')
  assert.equal(asked.github.calls.execute.length, 0)
})

test('issue שאינו בלוח: התוכנית מוסיפה אותו קודם ומשתמשת במזהה הפריט החדש', async () => {
  const d = deps({ github: fakeGithub({ state: { projectItemId: null, area: null, status: null } }) })
  const r = await handleDevhubAction({ request: req(), body: { ...AREA, expected: null } }, d)
  assert.match(r.body.plan[0].query, /addProjectV2ItemById/)
  assert.deepEqual(r.body.plan[1].variables.itemId, { fromStep: 'add-item', path: 'addProjectV2ItemById.item.id' })
})

test('ביצוע (dry-run כבוי + טוקן): נשלח פעם אחת; אותו idempotencyKey — אותה תשובה בלי כתיבה נוספת', async () => {
  const d = deps({ env: { DEVELOPER_HUB_ACTIONS_DRY_RUN: '0', GITHUB_DEVHUB_ACTIONS_TOKEN: 'w' }, idempotency: createIdempotencyStore() })
  const body = { ...AREA, idempotencyKey: 'key-12345678' }
  const a = await handleDevhubAction({ request: req(), body }, d)
  assert.equal(a.body.result, 'done')
  const b = await handleDevhubAction({ request: req(), body }, d)
  assert.equal(b.body.replay, true)
  assert.equal(d.github.calls.execute.length, 1)
  // משתמש אחר עם אותו מפתח — לא מקבל את התשובה של הראשון
  const other = { ...d, getSession: async () => ({ user: { id: 'u2' } }) }
  await handleDevhubAction({ request: req(), body }, other)
  assert.equal(d.github.calls.execute.length, 2)
})

test('עדיפות, תוויות, שיוך ודחיית המלצה — התוכנית לכל אחת', async () => {
  const run = (body, state) => handleDevhubAction({ request: req(), body }, deps({ github: fakeGithub({ state }) }))
  const p = await run({ action: 'set-priority', repo: 'otzaria', number: 5, value: 'High', expected: null })
  assert.match(p.body.plan[0].query, /setIssueFieldValue/)
  assert.equal(p.body.plan[0].variables.optionId, 'IFSSO_kgDOA-sU3Q')
  const l = await run({ action: 'set-labels', repo: 'otzaria', number: 5, add: ['search'], remove: ['bug'], expected: ['bug'] })
  assert.deepEqual(l.body.plan.map((s) => [s.method, s.path]), [['POST', '/repos/Otzaria/otzaria/issues/5/labels'], ['DELETE', '/repos/Otzaria/otzaria/issues/5/labels/bug']])
  const a = await run({ action: 'assign', repo: 'otzaria', number: 5, assignee: 'dev-b', expected: [] })
  assert.deepEqual(a.body.plan[0].body, { assignees: ['dev-b'] })
  const acc = await run({ action: 'triage-decision', repo: 'otzaria', number: 5, decision: 'accept', recommendedArea: 'חיפוש', expected: { area: 'PDF', status: 'ממתין לסיווג' } })
  assert.deepEqual(acc.body.plan.map((s) => s.variables.optionId), ['A_SEARCH', 'S2'])
  const rej = await run({ action: 'triage-decision', repo: 'otzaria', number: 5, decision: 'reject', recommendedArea: 'חיפוש', expected: { area: 'PDF', status: 'ממתין לסיווג' } })
  assert.equal(rej.body.plan[0].path, '/repos/Otzaria/otzaria/issues/5/comments')
  assert.match(rej.body.plan[0].body.body, /@dev-a/)
})

test('העברה: דיווח מהתוכנה חסום עד תיקון #322; issue שכבר הועבר — 409', async () => {
  const transfer = { action: 'approve-transfer', repo: 'otzaria', number: 5, targetRepo: 'otzaria-library', expected: 'otzaria' }
  const perms = { otzaria: 'write', 'otzaria-library': 'write' }
  const blocked = await handleDevhubAction({ request: req(), body: transfer }, deps({ github: fakeGithub({ perms, state: { labels: ['from-app'] } }) }))
  assert.equal(blocked.status, 409)
  assert.equal(blocked.body.error, 'transfer_blocked')
  // אחרי חיבור השער הקשיח (52 §4): "נפרס" לבדו כבר אינו מספיק — נדרשים גם "אומת בפיילוט" והדגל המפורש של הבעלים
  // (Phase 7) גם שלושת הדגלים אינם מספיקים בלי ראיית פיילוט שנרשמה באתר (transferPilot) — ראו evidenceWiring.test.mjs
  const allowed = await handleDevhubAction({ request: req(), body: transfer }, deps({ transferPilot: { load: async () => ({ ok: true }) }, env: { DEVELOPER_HUB_TRANSFER_FIX_DEPLOYED: '1', DEVELOPER_HUB_TRANSFER_FIX_VERIFIED: '1', DEVELOPER_HUB_TRANSFER_REAL_REPORTS: '1' }, github: fakeGithub({ perms, state: { labels: ['from-app'] } }) }))
  assert.equal(allowed.status, 200)
  const moved = await handleDevhubAction({ request: req(), body: AREA }, deps({ github: fakeGithub({ state: { repo: 'otzaria-library' } }) }))
  assert.equal(moved.status, 409)
  assert.equal(moved.body.error, 'moved')
})

test('העברה: השער הקשיח — הדגל "נפרס" לבדו אינו מספיק, וגם issue עם קישור דיווח בלי תווית חסום (evaluateTransferGate)', async () => {
  const transfer = { action: 'approve-transfer', repo: 'otzaria', number: 5, targetRepo: 'otzaria-library', expected: 'otzaria' }
  const perms = { otzaria: 'write', 'otzaria-library': 'write' }
  const run = (over, state) => handleDevhubAction({ request: req(), body: transfer }, deps({ ...over, github: fakeGithub({ perms, state }) }))
  // הדגל הישן לבדו (באג שנסגר): בשער הקודם פתח את ההעברה
  const deployedOnly = await run({ env: { DEVELOPER_HUB_TRANSFER_FIX_DEPLOYED: '1' } }, { labels: ['from-app'] })
  assert.equal(deployedOnly.status, 409)
  assert.equal(deployedOnly.body.error, 'transfer_blocked')
  assert.deepEqual(deployedOnly.body.blockers.map((b) => b.code).sort(), ['fix_not_verified', 'real_reports_flag_off'])
  // כל שלושת הדגלים, וגם ראיית פיילוט שנרשמה — מותר
  const all = await run({ transferPilot: { load: async () => ({ ok: true }) }, env: { DEVELOPER_HUB_TRANSFER_FIX_DEPLOYED: '1', DEVELOPER_HUB_TRANSFER_FIX_VERIFIED: '1', DEVELOPER_HUB_TRANSFER_REAL_REPORTS: '1' } }, { labels: ['from-app'] })
  assert.equal(all.status, 200)
  // issue בלי תווית אבל עם קישור דיווח (reports.byLocation): חסום בלי הדגלים
  const linked = await run({ reports: { byLocation: async () => ({ reportId: 'rep-1', history: [] }) } }, { labels: ['bug'] })
  assert.equal(linked.status, 409)
  assert.equal(linked.body.error, 'transfer_blocked')
  // issue רגיל (בלי תווית ובלי קישור): לא מושפע
  assert.equal((await run({ reports: { byLocation: async () => null } }, { labels: ['bug'] })).status, 200)
  // מתג חירום חוסם הכול
  const killed = await run({ env: { DEVELOPER_HUB_TRANSFER_KILL: '1' } }, { labels: ['bug'] })
  assert.equal(killed.status, 409)
  assert.equal(killed.body.blockers[0].code, 'killed')
})

test('קישור דיווח: רק דיווח שממתין, רק במאגר המוצר; כתיבה מותנית שנכשלה — 409', async () => {
  const reports = (r, linked = true) => ({ load: async () => r, link: async () => linked })
  const body = { idempotencyKey: 'report-link-key', action: 'link-report', reportId: 'abc-1', number: 5, expected: null }
  const dry = await handleDevhubAction({ request: req(), body }, deps({ reports: reports({ repo: 'Otzaria/otzaria', issueNumber: null, pending: true }) }))
  assert.equal(dry.body.result, 'dry-run')
  assert.deepEqual(dry.body.plan[0], { kind: 'site', op: 'link-report', description: 'קישור הדיווח ל-Otzaria/otzaria#5', reportId: 'abc-1', issueNumber: 5 })
  const notPending = await handleDevhubAction({ request: req(), body }, deps({ reports: reports({ repo: 'Otzaria/otzaria', issueNumber: 9, pending: false }) }))
  assert.equal(notPending.body.error, 'report_not_pending')
  assert.equal((await handleDevhubAction({ request: req(), body }, deps({ reports: reports(null) }))).status, 404)
  const race = await handleDevhubAction({ request: req(), body }, deps({ env: { DEVELOPER_HUB_ACTIONS_DRY_RUN: '0', GITHUB_DEVHUB_ACTIONS_TOKEN: 'w' }, reports: reports({ repo: 'Otzaria/otzaria', issueNumber: null, pending: true }, false) }))
  assert.equal(race.status, 409)
  const noPerm = await handleDevhubAction({ request: req(), body }, deps({ github: fakeGithub({ perms: {} }), reports: reports({ repo: 'Otzaria/otzaria', issueNumber: null, pending: true }) }))
  assert.equal(noPerm.body.error, 'github_permission')
})

test('קלט לא תקין — 400 בעברית (כולל expected חסר וערך לא מוכר)', async () => {
  for (const body of [
    { action: 'set-area', repo: 'otzaria', number: 5, value: 'חיפוש' },
    { action: 'set-area', repo: '../x', number: 5, value: 'חיפוש', expected: null },
    { action: 'set-area', repo: 'otzaria', number: 5, value: 'לא קיים', expected: null },
    { action: 'assign', repo: 'otzaria', number: 5, assignee: 'a b', expected: [] },
    { action: 'set-labels', repo: 'otzaria', number: 5, add: [], remove: [], expected: [] },
  ]) {
    const r = await handleDevhubAction({ request: req(), body }, deps())
    assert.equal(r.status, 400, JSON.stringify(body))
    assert.ok(/[א-ת]/.test(r.body.message))
  }
  assert.equal((await handleDevhubAction({ request: req(), body: { action: 'merge-pr' } }, deps())).body.error, 'unknown_action')
})

test('מגבלת קצב של GitHub — 429 עם הודעה בעברית; בלי טוקן קריאה — 503', async () => {
  const gh = fakeGithub()
  gh.loadIssueState = async () => { throw Object.assign(new Error('rl'), { kind: 'rate-limit', resetAt: Date.UTC(2026, 10, 29, 10, 0) }) }
  const r = await handleDevhubAction({ request: req(), body: AREA }, deps({ github: gh }))
  assert.equal(r.status, 429)
  assert.match(r.body.message, /מגבלת הבקשות/)
  assert.equal((await handleDevhubAction({ request: req(), body: AREA }, deps({ github: null }))).status, 503)
})

test('יומן פעולות: כל תוצאה נרשמת עם המבצע וה-login, כולל דחיות', async () => {
  const ok = deps()
  await handleDevhubAction({ request: req(), body: AREA }, ok)
  const [level, tag, json] = ok.logs[0]
  assert.equal(level, 'info')
  assert.equal(tag, '[devhub-action]')
  const entry = JSON.parse(json)
  assert.equal(entry.actorUserId, 'u1')
  assert.equal(entry.actorLogin, 'dev-a')
  assert.equal(entry.actorKind, 'human-via-site')
  assert.equal(entry.outcome, 'dry-run')
  const denied = deps({ user: { role: 'user' } })
  await handleDevhubAction({ request: req(), body: AREA }, denied)
  assert.equal(denied.logs[0][0], 'warn')
  assert.equal(JSON.parse(denied.logs[0][2]).outcome, 'forbidden_role')
})

test('preview then execute with one form key writes once instead of replaying the preview', async () => {
  const d = deps({ env: { DEVELOPER_HUB_ACTIONS_DRY_RUN: '0', GITHUB_DEVHUB_ACTIONS_TOKEN: 'w' }, idempotency: createIdempotencyStore() })
  const body = { ...AREA, idempotencyKey: 'preview-12345' }
  assert.equal((await handleDevhubAction({ request: req(), body: { ...body, dryRun: true } }, d)).body.result, 'dry-run')
  assert.equal((await handleDevhubAction({ request: req(), body }, d)).body.result, 'done')
  assert.equal(d.github.calls.execute.length, 1)
})

test('simultaneous duplicate requests share one mutation and replay still checks current permission', async () => {
  const d = deps({ env: { DEVELOPER_HUB_ACTIONS_DRY_RUN: '0', GITHUB_DEVHUB_ACTIONS_TOKEN: 'w' }, idempotency: createIdempotencyStore() })
  let release
  const gate = new Promise((r) => { release = r })
  let started
  const ready = new Promise((r) => { started = r })
  d.github.execute = async (steps) => { d.github.calls.execute.push(steps); started(); await gate; return ['done'] }
  const body = { ...AREA, idempotencyKey: 'concurrent-123' }
  const a = handleDevhubAction({ request: req(), body }, d)
  await ready
  const b = handleDevhubAction({ request: req(), body }, d)
  release()
  const responses = await Promise.all([a, b])
  assert.equal(d.github.calls.execute.length, 1)
  assert.equal(responses[1].body.replay, true)
  d.github.permission = async () => 'read'
  assert.equal((await handleDevhubAction({ request: req(), body }, d)).status, 403)
})

test('same key cannot silently replay a different action payload', async () => {
  const d = deps({ idempotency: createIdempotencyStore() })
  const body = { ...AREA, idempotencyKey: 'payload-12345' }
  await handleDevhubAction({ request: req(), body }, d)
  const r = await handleDevhubAction({ request: req(), body: { ...body, value: 'OCR' } }, d)
  assert.equal(r.status, 409)
  assert.equal(r.body.error, 'idempotency_conflict')
})

test('malformed JSON values and inherited action names return 400 without network requests', async () => {
  for (const action of ['constructor', '__proto__', 'toString']) {
    assert.equal((await handleDevhubAction({ request: req(), body: { action } }, deps())).status, 400)
  }
  for (const patch of [{ add: 'bug' }, { remove: {} }, { expected: [null] }, { add: [true] }, { number: true }, { number: 2147483648 }, { idempotencyKey: {} }]) {
    const d = deps()
    const r = await handleDevhubAction({ request: req(), body: { action: 'set-labels', repo: 'otzaria', number: 5, add: ['bug'], expected: [], ...patch } }, d)
    assert.equal(r.status, 400, JSON.stringify(patch))
    assert.equal(d.github.calls.loads, 0)
  }
})

test('report linking rejects transferred issues and repositories moved outside the organization', async () => {
  for (const state of [{ repo: 'otzaria-library' }, { repoOwner: 'other-org' }, { number: 50 }]) {
    const d = deps({ github: fakeGithub({ state }), reports: { load: async () => ({ repo: 'Otzaria/otzaria', pending: true }) } })
    const r = await handleDevhubAction({ request: req(), body: { action: 'link-report', reportId: 'r1', number: 5, expected: null } }, d)
    assert.equal(r.status, 409)
    assert.equal(r.body.error, 'moved')
    assert.equal(d.github.calls.execute.length, 0)
  }
})

test('actual writes require a retry key and uncertain partial failures warn before a new attempt', async () => {
  const d = deps({ env: { DEVELOPER_HUB_ACTIONS_DRY_RUN: '0', GITHUB_DEVHUB_ACTIONS_TOKEN: 'w' } })
  assert.equal((await handleDevhubAction({ request: req(), body: { ...AREA, idempotencyKey: undefined } }, d)).status, 400)
  assert.equal(d.github.calls.execute.length, 0)
  d.github.execute = async () => { throw new Error('upstream connection lost') }
  const failed = await handleDevhubAction({ request: req(), body: AREA }, d)
  assert.equal(failed.body.uncertain, true)
  assert.match(failed.body.message, /בוצעה בחלקה/)
})

const WRITE_ENV = { DEVELOPER_HUB_ACTIONS_DRY_RUN: '0', GITHUB_DEVHUB_ACTIONS_TOKEN: 'w' }
const ghErr = (status, extra = {}) => Object.assign(new Error(`GitHub ${status}`), { status, ...extra })

test('הרשאה נקבעת לפי ה-id היציב: ה-login הנוכחי מ-GitHub הוא שנשלח לבדיקת ההרשאה (לא ה-login מה-DB)', async () => {
  const d = deps({ identity: { id: 1, login: 'stale-old-name' }, github: fakeGithub({ logins: { 1: 'renamed-dev' }, perms: { otzaria: 'triage' } }) })
  const r = await handleDevhubAction({ request: req(), body: AREA }, d)
  assert.equal(r.body.result, 'dry-run')
  assert.deepEqual(d.github.calls.loginLookups, [1])
  assert.deepEqual(d.github.calls.perms, [['otzaria', 'renamed-dev']])
})

test('חשבון GitHub שלא נפתר מה-id (נמחק / שגיאה) — נכשל סגור, בלי בדיקת הרשאה ובלי כתיבה', async () => {
  const gone = deps({ github: fakeGithub({ logins: {} }) })
  const r = await handleDevhubAction({ request: req(), body: AREA }, gone)
  assert.equal(r.status, 403)
  assert.equal(r.body.error, 'github_not_linked')
  assert.equal(gone.github.calls.perms.length, 0)
  const down = deps()
  down.github.loginForId = async () => { throw ghErr(503) }
  const r2 = await handleDevhubAction({ request: req(), body: AREA }, down)
  assert.equal(r2.status, 502)
  assert.equal(down.github.calls.perms.length, 0)
  assert.equal(down.github.calls.execute.length, 0)
  for (const identity of [null, {}, { id: 0 }, { id: '1' }, { login: 'x' }]) {
    assert.equal((await handleDevhubAction({ request: req(), body: AREA }, deps({ identity }))).body.error, 'github_not_linked')
  }
})

test('בדיקת ההרשאה קודמת לכל פרט על ה-issue/הדיווח: בלי הרשאה — 403 בלבד, בלי 404/409/current', async () => {
  const noPerm = { otzaria: 'read' }
  const missing = deps({ github: Object.assign(fakeGithub({ perms: noPerm }), { loadIssueState: async () => null }) })
  assert.equal((await handleDevhubAction({ request: req(), body: AREA }, missing)).body.error, 'github_permission')
  const moved = deps({ github: fakeGithub({ perms: noPerm, state: { repo: 'secret-private' } }) })
  const m = await handleDevhubAction({ request: req(), body: AREA }, moved)
  assert.equal(m.status, 403)
  assert.equal(m.body.current, undefined)
  assert.equal(moved.github.calls.loads, 0)
  const rep = deps({ github: fakeGithub({ perms: noPerm }), reports: { load: async () => ({ repo: 'Otzaria/otzaria', pending: false, issueNumber: 77 }) } })
  const rr = await handleDevhubAction({ request: req(), body: { action: 'link-report', reportId: 'r1', number: 5, expected: null } }, rep)
  assert.equal(rr.status, 403)
  assert.equal(rr.body.current, undefined)
  assert.equal(rep.github.calls.loads, 0)
})

test('מועבר: גם למורשה לא מוחזר שם המאגר החדש', async () => {
  const d = deps({ github: fakeGithub({ state: { repo: 'secret-private' } }) })
  const r = await handleDevhubAction({ request: req(), body: AREA }, d)
  assert.equal(r.body.error, 'moved')
  assert.equal(r.body.current, undefined)
})

test('משתמש שנמחק מה-DB — 401 (לא 403 forbidden_role); משתמש בלי תפקיד — 403', async () => {
  const gone = await handleDevhubAction({ request: req(), body: AREA }, deps({ user: null }))
  assert.equal(gone.status, 401)
  assert.equal(gone.body.error, 'unauthorized')
  assert.equal((await handleDevhubAction({ request: req(), body: AREA }, deps({ user: { _id: 'u1', role: 'user' } }))).status, 403)
})

test('writeMayHaveHappened: uncertain רק כשייתכן שנכתב', async () => {
  const { writeMayHaveHappened: w } = await import('./handler.js')
  for (const status of [401, 403, 422]) assert.equal(w('write', ghErr(status)), false, String(status))
  assert.equal(w('write', ghErr(429, { kind: 'rate-limit' })), false)
  assert.equal(w('write', ghErr(0, { kind: 'auth' })), false)
  assert.equal(w('read', ghErr(0)), false)
  assert.equal(w('write', ghErr(0, { kind: 'unavailable', timeout: true })), true)
  assert.equal(w('write', ghErr(502)), true)
  assert.equal(w('write', new Error('boom')), true)
  assert.equal(w('write', ghErr(422, { stepsDone: 1 })), true)
  assert.equal(w('post', ghErr(422)), true)
})

test('כשל ידוע-מראש לפני כתיבה (401/403/422/429, project_meta) לא נעול: ניסיון חוזר באותו מפתח עובד', async () => {
  for (const make of [() => ghErr(403), () => ghErr(401, { kind: 'auth' }), () => ghErr(422), () => ghErr(429, { kind: 'rate-limit', resetAt: null })]) {
    const d = deps({ env: WRITE_ENV, idempotency: createIdempotencyStore() })
    let fail = true
    d.github.execute = async (steps) => { if (fail) throw make(); d.github.calls.execute.push(steps); return ['ok'] }
    const body = { ...AREA, idempotencyKey: 'retry-after-reject' }
    const first = await handleDevhubAction({ request: req(), body }, d)
    assert.equal(first.body.uncertain, false)
    fail = false
    const second = await handleDevhubAction({ request: req(), body }, d)
    assert.equal(second.body.result, 'done')
    assert.equal(second.body.replay, undefined)
  }
  const d = deps({ env: WRITE_ENV, idempotency: createIdempotencyStore() })
  let metaOk = false
  d.github.projectMeta = async () => (metaOk ? PROJECT : { projectId: 'P', fields: {} })
  const body = { ...AREA, idempotencyKey: 'meta-retry-key' }
  const first = await handleDevhubAction({ request: req(), body }, d)
  assert.equal(first.status, 502)
  assert.equal(first.body.error, 'project_meta')
  metaOk = true
  assert.equal((await handleDevhubAction({ request: req(), body }, d)).body.result, 'done')
})

test('כשל עמום או חלקי נשאר נעול (uncertain → action_in_progress/replay, בלי כתיבה חוזרת)', async () => {
  const d = deps({ env: WRITE_ENV, idempotency: createIdempotencyStore() })
  d.github.execute = async () => { throw ghErr(0, { kind: 'unavailable', timeout: true }) }
  const body = { ...AREA, idempotencyKey: 'ambiguous-key1' }
  assert.equal((await handleDevhubAction({ request: req(), body }, d)).body.uncertain, true)
  d.github.execute = async (steps) => { d.github.calls.execute.push(steps); return ['x'] }
  const again = await handleDevhubAction({ request: req(), body }, d)
  assert.equal(again.body.replay, true)
  assert.equal(d.github.calls.execute.length, 0)
})

test('dry-run שנכשל לא נועל את מפתח ה-preview', async () => {
  const d = deps({ idempotency: createIdempotencyStore() })
  let fail = true
  d.github.projectMeta = async () => { if (fail) throw ghErr(502); return PROJECT }
  const body = { ...AREA, idempotencyKey: 'preview-retry-1', dryRun: true }
  const first = await handleDevhubAction({ request: req(), body }, d)
  assert.equal(first.body.uncertain, false)
  fail = false
  assert.equal((await handleDevhubAction({ request: req(), body }, d)).body.result, 'dry-run')
})

test('מגבלת קצב למשתמש: 429 עם Retry-After, לפני GitHub', async () => {
  const d = deps({ env: { DEVELOPER_HUB_ACTIONS_DRY_RUN: '1' } })
  d.rateLimit = async () => ({ ok: false, retryAfter: 17 })
  const res = await handleDevhubAction({ request: req(), body: AREA }, d)
  assert.equal(res.status, 429)
  assert.equal(res.body.error, 'rate_limited')
  assert.equal(res.headers['retry-after'], '17')
  assert.equal(d.github.calls.loads, 0)
})

test('יומן ביקורת מלא נשמר: פעולה, מבצע, יעד, ערכים, dry-run ומפתח — בלי סודות', async () => {
  const d = deps({ env: { DEVELOPER_HUB_ACTIONS_DRY_RUN: '1' } })
  const saved = []
  d.audit = { write: async (e) => { saved.push(e) } }
  d.rateLimit = async () => ({ ok: true })
  const res = await handleDevhubAction({ request: req(), body: AREA }, d)
  assert.equal(res.status, 200)
  assert.equal(saved.length, 1)
  const e = saved[0]
  assert.equal(e.action, 'set-area'); assert.equal(e.actorUserId, 'u1'); assert.equal(e.actorGithubId, 1); assert.equal(e.actorLogin, 'dev-a')
  assert.equal(e.repo, 'otzaria'); assert.equal(e.number, 5); assert.equal(e.dryRun, true); assert.equal(e.idempotencyKey, 'area-request-key')
  assert.equal(e.outcome, 'dry-run'); assert.ok(e.current !== undefined && e.desired !== undefined)
  assert.doesNotMatch(JSON.stringify(e), /token/i)
})

test('כשל בשמירת היומן לא משנה את תוצאת הפעולה', async () => {
  const d = deps({ env: { DEVELOPER_HUB_ACTIONS_DRY_RUN: '1' } })
  d.audit = { write: async () => { throw new Error('db down') } }
  const res = await handleDevhubAction({ request: req(), body: AREA }, d)
  assert.equal(res.status, 200)
})

test('issue and PR comments require real repo permission, stable identity and an unlocked active item; retry writes once', async () => {
  const body = { action: 'add-comment', repo: 'otzaria', number: 5, kind: 'issue', value: 'תודה על הדיווח', expected: 'I_1', idempotencyKey: 'comment-unique' }
  for (const [github, expectedStatus] of [
    [fakeGithub({ perms: { otzaria: 'read' } }), 403],
    [fakeGithub({ state: { issueId: 'I_other' } }), 409],
    [fakeGithub({ state: { archived: true } }), 403],
    [fakeGithub({ state: { locked: true } }), 403],
  ]) {
    const d = deps({ env: WRITE_ENV, github })
    assert.equal((await handleDevhubAction({ request: req(), body }, d)).status, expectedStatus)
    assert.equal(github.calls.execute.length, 0)
  }
  const d = deps({ env: WRITE_ENV, idempotency: createIdempotencyStore() })
  assert.equal((await handleDevhubAction({ request: req(), body }, d)).body.result, 'done')
  assert.equal((await handleDevhubAction({ request: req(), body }, d)).body.replay, true)
  assert.equal(d.github.calls.execute.length, 1)
  assert.match(d.github.calls.execute[0][0].body.body, /dev-a/)
  assert.match(d.github.calls.execute[0][0].path, /issues\/5\/comments$/)
  assert.ok(!JSON.stringify(d.logs).includes(body.value))
  d.github.loadPrCommentState = d.github.loadIssueState
  assert.equal((await handleDevhubAction({ request: req(), body: { ...body, kind: 'pr', idempotencyKey: 'comment-pr-unique' } }, d)).body.result, 'done')
  assert.equal(d.github.calls.execute.length, 2)
})
