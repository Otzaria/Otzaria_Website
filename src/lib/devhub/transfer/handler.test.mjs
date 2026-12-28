// שערי ה-API של העברה / שכפול / פיצול: מתגים כבויים, CSRF, תפקיד, חשבון מקושר, הרשאות GitHub, dry-run כברירת מחדל,
// כתיבה רק במאגרי בדיקה, ניסיון חוזר בטוח, ויומן. GitHub ומסד מדומים — אין רשת ואין כתיבה אמיתית.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryStore } from '../automation/store.js'
import { handleTransferOperation } from './handler.js'

const BASE_ENV = { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_TRANSFER_ENABLED: '1', DEVELOPER_HUB_TRANSFER_CLONE: '1', DEVELOPER_HUB_TRANSFER_SPLIT: '1', NEXTAUTH_URL: 'https://otzaria.org' }
const WRITE_ENV = { ...BASE_ENV, DEVELOPER_HUB_TRANSFER_DRY_RUN: '0', GITHUB_DEVHUB_ACTIONS_TOKEN: 'w', DEVELOPER_HUB_TRANSFER_TEST_REPOS: 'xfer-a,xfer-b,xfer-c' }
const req = (headers = { origin: 'https://otzaria.org', 'sec-fetch-site': 'same-origin' }) => new Request('https://otzaria.org/api/developers/transfer', { method: 'POST', headers })

const issue = (repo, o = {}) => ({
  repo, number: 5, nodeId: 'I_5', databaseId: 5, title: 'ספר חסר', body: 'גוף', url: `https://github.com/Otzaria/${repo}/issues/5`, state: 'open', stateReason: null, visibility: 'public',
  archived: false, labels: ['bug'], assignees: ['dev-a'], milestone: null, issueType: null, commentsCount: 2, projectItems: [], linkedPrs: [], ...o,
})
const repoFacts = (repo, o = {}) => ({ repo, found: true, archived: false, issuesEnabled: true, visibility: 'public', labels: ['bug'], milestones: [], issueTypes: [], assignableLogins: ['dev-a'], ...o })

function fakeGithub({ perms = {}, issues = {}, subs = [] } = {}) {
  const writes = []
  const created = []
  return {
    writes, created,
    async loadIssueFacts(repo) { return issues[repo] === null ? null : issues[repo] ?? issue(repo) },
    async loadRepoFacts(repo) { return repoFacts(repo) },
    async permission(repo) { return perms[repo] ?? 'write' },
    async listSubIssues() { return subs },
    async resolveIssueLocation() { return { repo: 'xfer-b', number: 9, nodeId: 'I_5' } },
    async createIssue(repo, p) { writes.push(['create', repo]); const n = 30 + created.length; const c = { id: 500 + n, nodeId: `I_${n}`, number: n, url: `https://github.com/Otzaria/${repo}/issues/${n}`, body: p.body }; created.push(c); return c },
    async commentOnIssue(repo, number) { writes.push(['comment', repo, number]); return { id: 1 } },
    async addSubIssue() { writes.push(['attach']); return { ok: true } },
    async addBlockedBy() { writes.push(['block']); return { ok: true } },
    async findIssueByMarker(repo, m) { return created.find((c) => c.body.includes(m)) ?? null },
    async findCommentByMarker() { return null },
  }
}
const mkDeps = (o = {}) => {
  const logs = []
  return {
    env: o.env ?? BASE_ENV,
    getSession: async () => ('session' in o ? o.session : { user: { id: 'u1' } }),
    loadUser: async () => ('user' in o ? o.user : { _id: 'u1', role: 'developer' }),
    getIdentity: async () => ('identity' in o ? o.identity : { login: 'dev-a' }),
    github: 'github' in o ? o.github : fakeGithub(),
    store: o.store ?? createMemoryStore(),
    reports: o.reports,
    logger: { info: (...a) => logs.push(a), warn: (...a) => logs.push(a) }, logs,
  }
}
const call = (body, deps = mkDeps(), r = req()) => handleTransferOperation({ request: r, body }, deps)
const previewOf = async (body, deps) => (await call({ ...body, op: body.op === 'split' ? 'split-preview' : 'clone-preview' }, deps)).body.digest
const CLONE = { op: 'clone', repo: 'xfer-a', number: 5, targetRepo: 'xfer-b', edits: {} }

test('שערים לפי הסדר: מתג ראשי 404, CSRF 403, בלי session 401, תפקיד 403, כלי כבוי 403, קלט 400, בלי חשבון מקושר 403', async () => {
  assert.equal((await call(CLONE, mkDeps({ env: {} }))).status, 404)
  assert.equal((await call(CLONE, mkDeps(), req({ origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }))).status, 403)
  assert.equal((await call(CLONE, mkDeps({ session: null }))).status, 401)
  assert.equal((await call(CLONE, mkDeps({ user: { role: 'user' } }))).status, 403)
  const off = await call(CLONE, mkDeps({ env: { ...BASE_ENV, DEVELOPER_HUB_TRANSFER_CLONE: '0' } }))
  assert.equal(off.status, 403)
  assert.equal(off.body.error, 'feature_disabled')
  assert.equal((await call({ op: 'clone', repo: '../x', number: 5, targetRepo: 'a' })).status, 400)
  assert.equal((await call({ op: 'nope', repo: 'a', number: 1 })).status, 400)
  assert.equal((await call(CLONE, mkDeps({ identity: null }))).status, 403)
})

test('הרשאת GitHub חסרה במקור או ביעד: 403, בלי כתיבה', async () => {
  const gh = fakeGithub({ perms: { 'xfer-b': 'read' } })
  const r = await call(CLONE, mkDeps({ github: gh, env: WRITE_ENV }))
  assert.equal(r.status, 403)
  assert.equal(r.body.error, 'github_permission')
  assert.equal(gh.writes.length, 0)
})

test('ברירת מחדל dry-run: שכפול מחזיר תוכנית ולא כותב כלום (גם עם מתגים דלוקים); וגם בלי טוקן כתיבה', async () => {
  const gh = fakeGithub()
  const r = await call(CLONE, mkDeps({ github: gh }))
  assert.equal(r.status, 200)
  assert.equal(r.body.result, 'dry-run')
  assert.equal(r.body.plan.ok, true)
  assert.equal(gh.writes.length, 0)
  const noToken = await call(CLONE, mkDeps({ github: gh, env: { ...BASE_ENV, DEVELOPER_HUB_TRANSFER_DRY_RUN: '0', DEVELOPER_HUB_TRANSFER_TEST_REPOS: 'xfer-a,xfer-b' } }))
  assert.equal(noToken.body.result, 'dry-run')
  const forced = await call({ ...CLONE, dryRun: true }, mkDeps({ github: gh, env: WRITE_ENV }))
  assert.equal(forced.body.result, 'dry-run')
  assert.equal(gh.writes.length, 0)
})

test('כתיבה אמיתית מחוץ למאגרי בדיקה: 403 write_scope ואין כתיבה — גם כש-dry-run כבוי וכל המתגים דולקים', async () => {
  const gh = fakeGithub()
  const env = { ...WRITE_ENV, DEVELOPER_HUB_TRANSFER_TEST_REPOS: 'xfer-a' }
  const scoped = mkDeps({ github: gh, env })
  const r = await call({ ...CLONE, digest: await previewOf(CLONE, scoped) }, scoped)
  assert.equal(r.status, 403)
  assert.equal(r.body.error, 'write_scope')
  assert.match(r.body.message, /מאגר בדיקה/)
  assert.equal(gh.writes.length, 0)
  const killDeps = mkDeps({ github: gh, env: { ...WRITE_ENV, DEVELOPER_HUB_TRANSFER_KILL: '1' } })
  const killed = await call({ ...CLONE, digest: await previewOf(CLONE, killDeps) }, killDeps)
  assert.equal(killed.status, 403)
  assert.equal(gh.writes.length, 0)
})

test('שכפול במאגרי בדיקה: נכתב פעם אחת; בקשה חוזרת — replayed בלי כתיבה נוספת; digest שהשתנה — 409', async () => {
  const gh = fakeGithub()
  const deps = mkDeps({ github: gh, env: WRITE_ENV })
  const preview = await call({ ...CLONE, op: 'clone-preview' }, deps)
  assert.equal(preview.body.result, 'preview')
  const ok = await call({ ...CLONE, digest: preview.body.digest }, deps)
  assert.equal(ok.status, 200)
  assert.equal(ok.body.result, 'done')
  assert.equal(gh.created.length, 1)
  assert.deepEqual(gh.writes.map((w) => w[0]), ['create', 'comment'])
  const again = await call({ ...CLONE, digest: preview.body.digest }, deps)
  assert.equal(again.body.result, 'replayed')
  assert.equal(gh.created.length, 1)
  const stale = await call({ ...CLONE, digest: 'x'.repeat(64) }, deps)
  assert.equal(stale.status, 409)
  assert.equal(stale.body.error, 'conflict')
  const prev2 = await call({ ...CLONE, op: 'clone-preview' }, deps)
  assert.ok(prev2.body.plan.blockers.some((b) => b.code === 'already_cloned'))
})

test('תוכנית חסומה (Issues כבויים ביעד): תצוגה מקדימה מציגה חוסם; ביצוע — 409 blocked', async () => {
  const gh = fakeGithub()
  gh.loadRepoFacts = async (repo) => repoFacts(repo, { issuesEnabled: false })
  const p = await call({ ...CLONE, op: 'clone-preview' }, mkDeps({ github: gh, env: WRITE_ENV }))
  assert.equal(p.body.plan.ok, false)
  const r = await call(CLONE, mkDeps({ github: gh, env: WRITE_ENV }))
  assert.equal(r.status, 409)
  assert.equal(r.body.error, 'blocked')
})

const SPLIT = {
  op: 'split', repo: 'xfer-a', number: 5, requestKey: 'req-split-1',
  children: [
    { key: 'a', repo: 'xfer-b', title: 'משימה א', scope: 'תכולה א', assignees: ['dev-a'] },
    { key: 'b', repo: 'xfer-c', title: 'משימה ב', scope: 'תכולה ב', assignees: ['dev-a'], dependsOn: ['a'] },
  ],
}

test('פיצול: תצוגה מקדימה ו-dry-run בלי כתיבה; ביצוע במאגרי בדיקה יוצר ומצרף; ריצה חוזרת replayed', async () => {
  const gh = fakeGithub()
  const deps = mkDeps({ github: gh, env: WRITE_ENV })
  const preview = await call({ ...SPLIT, op: 'split-preview' }, deps)
  assert.equal(preview.body.result, 'preview')
  assert.equal(preview.body.plan.children.length, 2)
  assert.equal(gh.writes.length, 0)
  const dry = await call(SPLIT, mkDeps({ github: gh }))
  assert.equal(dry.body.result, 'dry-run')
  assert.equal(gh.writes.length, 0)
  const real = await call({ ...SPLIT, digest: preview.body.digest }, deps)
  assert.equal(real.body.result, 'done')
  assert.equal(gh.created.length, 2)
  assert.equal(gh.writes.filter((w) => w[0] === 'attach').length, 2)
  const again = await call({ ...SPLIT, digest: preview.body.digest }, deps)
  assert.equal(again.body.result, 'replayed')
  assert.equal(gh.created.length, 2)
})

test('פיצול עם כישלון חלקי: 207, המצב נשמר, והמשך באותה בקשה משלים בלי יצירה כפולה', async () => {
  const gh = fakeGithub()
  let failOnce = true
  const orig = gh.addSubIssue
  gh.addSubIssue = async (...a) => { if (failOnce) { failOnce = false; throw Object.assign(new Error('bad gateway'), { status: 502 }) } return orig(...a) }
  const store = createMemoryStore()
  const deps = mkDeps({ github: gh, env: WRITE_ENV, store })
  const digest = await previewOf(SPLIT, deps)
  const first = await call({ ...SPLIT, digest }, deps)
  assert.equal(first.status, 207)
  assert.equal(first.body.result, 'partial')
  assert.equal(first.body.resumable, true)
  assert.equal(gh.created.length, 2)
  const second = await call({ ...SPLIT, digest }, mkDeps({ github: gh, env: WRITE_ENV, store }))
  assert.equal(second.body.result, 'done')
  assert.equal(gh.created.length, 2, 'בלי יצירה כפולה')
})

test('בדיקת סגירת אב: מחזירה פסק דין והתקדמות מ-sub-issues של GitHub', async () => {
  const gh = fakeGithub({ subs: [{ repo: 'xfer-b', number: 1, state: 'closed', stateReason: 'completed' }, { repo: 'xfer-c', number: 2, state: 'open', stateReason: null }] })
  const r = await call({ op: 'parent-close-check', repo: 'xfer-a', number: 5 }, mkDeps({ github: gh }))
  assert.equal(r.body.verdict.allowed, false)
  assert.equal(r.body.progress.percent, 50)
})

test('תצוגה מקדימה להעברה: דיווח אמיתי חסום עם סיבות; snapshot נשמר; אימות אחרי ההעברה לפי ה-snapshot', async () => {
  const reports = {
    byLocation: async () => ({ reportId: 'rep-1', history: [] }),
    verificationData: async () => ({
      before: { reportId: 'rep-1', historyLength: 0, filesCount: 1, contactLogCount: 1, contentHash: 'h', status: 'open' },
      report: { reportId: 'rep-1', repo: 'xfer-b', number: 9, nodeId: 'I_5', history: [{ repo: 'xfer-a', number: 5 }], filesCount: 1, contactLogCount: 1, contentHash: 'h', status: 'open' },
      notifications: [], bystander: { reportId: 'o', status: 'open', contactLogCount: 0, expectedContactLogCount: 0 },
    }),
  }
  const gh = fakeGithub({ issues: { 'xfer-a': issue('xfer-a', { labels: ['from-app', 'bug'] }), 'xfer-b': issue('xfer-b', { number: 9, labels: ['bug'], assignees: ['dev-a'] }) } })
  const prod = await call({ op: 'transfer-preview', repo: 'xfer-a', number: 5, targetRepo: 'otzaria' }, mkDeps({ github: gh, reports }))
  assert.equal(prod.body.preview.canProceed, false)
  assert.ok(prod.body.preview.blockers.some((b) => b.code === 'fix_not_verified'))
  const store = createMemoryStore()
  const pilotEnv = { ...BASE_ENV, DEVELOPER_HUB_TRANSFER_TEST_REPOS: 'xfer-a,xfer-b' }
  const pilot = await call({ op: 'transfer-preview', repo: 'xfer-a', number: 5, targetRepo: 'xfer-b' }, mkDeps({ github: gh, reports, env: pilotEnv, store }))
  assert.equal(pilot.body.preview.canProceed, true)
  assert.equal(pilot.body.preview.gate.mode, 'pilot')
  const verify = await call({ op: 'transfer-verify', repo: 'xfer-a', number: 5, snapshotKey: pilot.body.snapshotKey }, mkDeps({ github: gh, reports, env: pilotEnv, store }))
  assert.equal(verify.body.result, 'verification')
  assert.equal(verify.body.verification.failures, 0, JSON.stringify(verify.body.verification.checks.filter((c) => c.status !== 'pass')))
  const missing = await call({ op: 'transfer-verify', repo: 'xfer-a', number: 5, snapshotKey: 'sdoesnotexist1234' }, mkDeps({ github: gh, reports, env: pilotEnv, store }))
  assert.equal(missing.status, 404)
})

test('יומן: כל תוצאה נרשמת (גם דחיות), בלי תוכן issue', async () => {
  const deps = mkDeps({ github: fakeGithub() })
  await call(CLONE, deps)
  await call(CLONE, mkDeps({ session: { user: { id: 'u1' } }, user: { role: 'user' }, store: deps.store }))
  const rows = await deps.store.list('audit')
  assert.equal(rows.length, 2)
  assert.ok(rows.every((r) => !JSON.stringify(r.value).includes('ספר חסר')))
  assert.deepEqual(rows.map((r) => r.value.outcome).sort(), ['dry-run', 'forbidden_role'])
})

test('previews and parent checks authorize source before loading any private issue facts', async () => {
  for (const op of ['transfer-preview', 'transfer-verify', 'clone-preview', 'parent-close-check']) {
    const gh = fakeGithub()
    gh.permission = async () => null
    gh.loadIssueFacts = async () => assert.fail('unauthorized facts read')
    const r = await call({ op, repo: 'xfer-a', number: 5, targetRepo: 'xfer-b', snapshotKey: 'snapshot-123' }, mkDeps({ github: gh }))
    assert.equal(r.status, 403, op)
  }
})

test('transfer preview checks target permission before reading its metadata', async () => {
  const gh = fakeGithub()
  gh.permission = async (repo) => repo === 'xfer-a' ? 'write' : null
  gh.loadRepoFacts = async () => assert.fail('unauthorized target read')
  const r = await call({ op: 'transfer-preview', repo: 'xfer-a', number: 5, targetRepo: 'xfer-b' }, mkDeps({ github: gh }))
  assert.equal(r.status, 403)
})

test('verification binds snapshot to requested source and authorizes snapshot target and resolved location', async () => {
  for (const variant of ['mismatch', 'target', 'resolved']) {
    const gh = fakeGithub()
    const deps = mkDeps({ github: gh })
    const preview = await call({ op: 'transfer-preview', repo: 'xfer-a', number: 5, targetRepo: 'xfer-b' }, deps)
    assert.equal(preview.status, 200)
    if (variant === 'target') gh.permission = async (repo) => repo === 'xfer-b' ? null : 'write'
    if (variant === 'resolved') {
      gh.resolveIssueLocation = async () => ({ repo: 'secret', number: 9 })
      gh.permission = async (repo) => repo === 'secret' ? null : 'write'
    }
    const read = gh.loadIssueFacts
    gh.loadIssueFacts = async (repo, n) => { assert.equal(repo, 'xfer-a'); return read(repo, n) }
    const r = await call({ op: 'transfer-verify', repo: 'xfer-a', number: variant === 'mismatch' ? 6 : 5, snapshotKey: preview.body.snapshotKey }, deps)
    assert.equal(r.status, variant === 'mismatch' ? 409 : 403, variant)
  }
})

test('verification works when the original GraphQL issue is gone after transfer', async () => {
  const gh = fakeGithub()
  const deps = mkDeps({ github: gh })
  const preview = await call({ op: 'transfer-preview', repo: 'xfer-a', number: 5, targetRepo: 'xfer-b' }, deps)
  const originalLoad = gh.loadIssueFacts
  gh.loadIssueFacts = async (repo, number) => repo === 'xfer-a' ? null : originalLoad(repo, number)
  const r = await call({ op: 'transfer-verify', repo: 'xfer-a', number: 5, snapshotKey: preview.body.snapshotKey }, deps)
  assert.equal(r.status, 200)
  assert.equal(r.body.result, 'verification')
})

test('כתיבה אמיתית בשכפול ובפיצול דורשת digest: בלעדיו 400 digest_required ואין כתיבה; ב-dry-run ובתצוגה מקדימה אין צורך', async () => {
  for (const body of [CLONE, SPLIT]) {
    const gh = fakeGithub()
    const deps = mkDeps({ github: gh, env: WRITE_ENV })
    const r = await call(body, deps)
    assert.equal(r.status, 400)
    assert.equal(r.body.error, 'digest_required')
    assert.equal(gh.writes.length, 0)
    const dry = await call(body, mkDeps({ github: gh }))
    assert.equal(dry.body.result, 'dry-run')
  }
})

test('הגבלת קצב: 429 עם retry-after אחרי בדיקת התפקיד ולפני כל קריאה ל-GitHub; תפקיד לא מתאים נשאר 403', async () => {
  const gh = fakeGithub()
  let reads = 0
  gh.permission = async () => { reads += 1; return 'write' }
  const seen = []
  const rateLimit = async (id) => { seen.push(id); return { ok: false, retryAfter: 7 } }
  const r = await call(CLONE, { ...mkDeps({ github: gh }), rateLimit })
  assert.equal(r.status, 429)
  assert.equal(r.body.error, 'rate_limited')
  assert.equal(r.headers['retry-after'], '7')
  assert.equal(reads, 0)
  assert.deepEqual(seen, ['u1'])
  const role = await call(CLONE, { ...mkDeps({ github: gh, user: { role: 'user' } }), rateLimit })
  assert.equal(role.status, 403)
  assert.equal(seen.length, 1, 'תפקיד לא מתאים לא צורך מכסה')
  const ok = await call({ ...CLONE, op: 'clone-preview' }, { ...mkDeps({ github: gh }), rateLimit: async () => ({ ok: true }) })
  assert.equal(ok.status, 200)
})

test('מתג חירום שנדלק באמצע ריצה עוצר לפני הצעד הבא: 207 partial עם aborted, בלי צעדים נוספים; ההמשך אחרי הכיבוי משלים', async () => {
  const gh = fakeGithub()
  const env = { ...WRITE_ENV }
  const store = createMemoryStore()
  const deps = mkDeps({ github: gh, env, store })
  const digest = await previewOf(SPLIT, deps)
  const create = gh.createIssue
  gh.createIssue = async (...a) => { const c = await create(...a); env.DEVELOPER_HUB_TRANSFER_KILL = '1'; return c }
  const first = await call({ ...SPLIT, digest }, deps)
  assert.equal(first.status, 207)
  assert.equal(first.body.aborted, true)
  assert.equal(gh.created.length, 1, 'נוצרה משימה אחת בלבד לפני העצירה')
  assert.equal(gh.writes.filter((w) => w[0] === 'attach' || w[0] === 'comment').length, 0)
  delete env.DEVELOPER_HUB_TRANSFER_KILL
  gh.createIssue = create
  const second = await call({ ...SPLIT, digest }, deps)
  assert.equal(second.body.result, 'done')
  assert.equal(gh.created.length, 2, 'בלי יצירה כפולה')
})

test('שכפול ממאגר ציבורי למאגר פרטי: ההערה בציבורי לא חושפת את שם המאגר הפרטי; פיצול מאב ציבורי למאגר פרטי — הערת הסיכום לא חושפת שם, מספר או כותרת', async () => {
  const gh = fakeGithub()
  gh.loadRepoFacts = async (repo) => repoFacts(repo, repo === 'xfer-b' ? { visibility: 'private' } : {})
  const comments = []
  gh.commentOnIssue = async (repo, number, text) => { comments.push(text); return { id: 1 } }
  const deps = mkDeps({ github: gh, env: WRITE_ENV })
  const digest = await previewOf(CLONE, deps)
  assert.ok((await call({ ...CLONE, op: 'clone-preview' }, deps)).body.plan.warnings.some((w) => w.code === 'link_back_redacted'))
  assert.equal((await call({ ...CLONE, digest }, deps)).body.result, 'done')
  assert.equal(comments.length, 1)
  assert.doesNotMatch(comments[0], /xfer-b/)
  assert.doesNotMatch(comments[0], /#30/)

  const gh2 = fakeGithub()
  gh2.loadRepoFacts = gh.loadRepoFacts
  const notes = []
  gh2.commentOnIssue = async (repo, number, text) => { notes.push(text); return { id: 1 } }
  const deps2 = mkDeps({ github: gh2, env: WRITE_ENV })
  const d2 = await previewOf(SPLIT, deps2)
  assert.equal((await call({ ...SPLIT, digest: d2 }, deps2)).body.result, 'done')
  assert.equal(notes.length, 1)
  assert.doesNotMatch(notes[0], /xfer-b/)
  assert.doesNotMatch(notes[0], /משימה א/)
})
