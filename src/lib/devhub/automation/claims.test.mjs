/**
 * "קח לטיפולי" / שחרור / בקשות claim: מסלול ישיר מול claim מאושר, התנגשות בין שני מפתחים, בקשה חוזרת, ביטול, שחרור,
 * שינוי הרשאה, משימה שאינה פנויה, ומשימה שנסגרה באמצע. GitHub ותשתית #330 מדומים לגמרי — אין רשת ואין כתיבה אמיתית.
 * הרצה: node --test src/lib/devhub/automation/claims.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryStore } from './store.js'
import { cancelClaim, decideClaim, listPendingClaims, releaseTask, takeTask, CLAIM_REJECT_COOLDOWN_MS, MAX_PENDING_CLAIMS_PER_USER } from './claims.js'

const silent = { info() {}, warn() {} }

/** GitHub + runAction מדומים שמתנהגים כמו #330: assign מוסיף, unassign מסיר, expected שונה — 409, הרשאה לפי login */
function world({ assignees = [], state = 'OPEN', perms = {}, repo = 'otzaria', now = Date.now } = {}) {
  const w = { assignees: [...assignees], state, perms: { ...perms }, actions: [], hooks: {}, stale: null }
  const snap = () => ({ issueId: 'I_5', number: 5, repo, repoOwner: 'Otzaria', state: w.state, labels: [], assignees: [...w.assignees] })
  const github = {
    async loadIssueState() { if (w.stale) { const s = w.stale; w.stale = null; return s } return snap() },
    async permission(_r, login) { return w.perms[login] ?? null },
  }
  async function runAction(body) {
    w.actions.push(body)
    if (w.hooks.beforeAction) await w.hooks.beforeAction(body)
    if (w.hooks.actionDisabled) return { status: 403, body: { ok: false, error: 'action_disabled' } }
    if (w.hooks.forbid) return { status: 403, body: { ok: false, error: 'github_permission' } }
    if (body.dryRun) return { status: 200, body: { ok: true, result: 'dry-run', plan: [{ kind: 'rest', description: body.action }] } }
    if (w.hooks.failUncertain) { if (w.hooks.failUncertain === 'wrote') w.assignees.push(body.assignee); return { status: 502, body: { ok: false, error: 'github_unavailable', uncertain: true } } }
    if (!w.hooks.skipExpected && JSON.stringify([...body.expected].sort()) !== JSON.stringify([...w.assignees].sort())) return { status: 409, body: { ok: false, error: 'conflict', current: [...w.assignees].sort() } }
    if (body.action === 'assign') { if (!w.assignees.includes(body.assignee)) w.assignees.push(body.assignee); if (w.hooks.closeAfterWrite) w.state = 'CLOSED' }
    else if (body.action === 'unassign') w.assignees = w.assignees.filter((a) => a !== body.assignee)
    return { status: 200, body: { ok: true, result: 'done' } }
  }
  const store = createMemoryStore({ now })
  const deps = { github, store, runAction, logger: silent, now }
  return { w, deps, store }
}
const dev = (login) => ({ login, userId: `u-${login}`, siteRole: true })
const volunteer = (login) => ({ login, userId: `u-${login}`, siteRole: false })
const take = (deps, actor, extra = {}) => takeTask(deps, { actor, repo: 'otzaria', number: 5, ...extra })

test('מסלול ישיר: מפתח עם הרשאת triage — assign דרך #330 עם expected, ואימות בקריאה חוזרת', async () => {
  const { w, deps } = world({ perms: { alice: 'triage' } })
  const r = await take(deps, dev('alice'))
  assert.deepEqual([r.ok, r.outcome], [true, 'taken'])
  assert.deepEqual(w.assignees, ['alice'])
  assert.deepEqual(w.actions.map((a) => [a.action, a.assignee, a.expected]), [['assign', 'alice', []]])
  assert.match(w.actions[0].idempotencyKey, /^take_[0-9a-f]{40}$/)
})

test('בקשה חוזרת: כבר משויך אליי — already_mine בלי כתיבה נוספת', async () => {
  const { w, deps } = world({ assignees: ['alice'], perms: { alice: 'write' } })
  const r = await take(deps, dev('alice'))
  assert.deepEqual([r.ok, r.outcome], [true, 'already_mine'])
  assert.equal(w.actions.length, 0)
})

test('משימה שכבר אינה פנויה — not_free עם המשויכים; אחראי ניתוב שנרשם כ"אחריות בלבד" אינו מונע לקיחה', async () => {
  const { w, deps } = world({ assignees: ['bob'], perms: { alice: 'write' } })
  const r = await take(deps, dev('alice'))
  assert.deepEqual([r.ok, r.outcome, r.assignees], [false, 'not_free', ['bob']])
  assert.equal(w.actions.length, 0)
  const routed = world({ assignees: ['maint'], perms: { alice: 'write' } })
  routed.deps.routingOnlyAssignees = ['maint']
  assert.equal((await take(routed.deps, dev('alice'))).outcome, 'taken')
})

test('משימה סגורה, לא קיימת או שהועברה — לא כותבים', async () => {
  const closed = world({ state: 'CLOSED', perms: { alice: 'write' } })
  assert.equal((await take(closed.deps, dev('alice'))).outcome, 'closed')
  assert.equal(closed.w.actions.length, 0)
  const missing = world()
  missing.deps.github.loadIssueState = async () => null
  assert.equal((await take(missing.deps, dev('alice'))).outcome, 'not_found')
  const moved = world({ repo: 'otzaria-library', perms: { alice: 'write' } })
  assert.equal((await take(moved.deps, dev('alice'))).outcome, 'moved')
})

test('שני מפתחים בו-זמנית: שניהם עוברים את בדיקת expected והכתיבה — מזוהה contested אחרי אימות, עם הצעה מי ביקש ראשון', async () => {
  const { w, deps } = world({ perms: { alice: 'write', bob: 'write' } })
  w.hooks.skipExpected = true // שתי הבקשות נבדקו מול אותו מצב ישן, כמו מרוץ אמיתי
  const [a, b] = await Promise.all([take(deps, dev('alice')), take(deps, dev('bob'))])
  assert.deepEqual(w.assignees.sort(), ['alice', 'bob'])
  const outcomes = [a.outcome, b.outcome]
  assert.ok(outcomes.includes('contested'), `לפחות אחד מזהה התנגשות: ${outcomes}`)
  const contested = [a, b].find((r) => r.outcome === 'contested')
  assert.equal(contested.ok, true)
  assert.equal(contested.others.length, 1)
  assert.ok(contested.suggestion)
})

test('שינוי בידי מישהו אחר בין הקריאה לכתיבה (409): קריאה חוזרת ודיווח; אם בינתיים נלקחה אליי — already_mine', async () => {
  const { w, deps } = world({ perms: { alice: 'write' } })
  w.hooks.beforeAction = async () => { w.assignees = ['bob'] }
  const r = await take(deps, dev('alice'))
  assert.deepEqual([r.ok, r.outcome, r.assignees], [false, 'conflict', ['bob']])
  const mine = world({ perms: { alice: 'write' } })
  mine.w.hooks.beforeAction = async () => { mine.w.assignees = ['alice', 'x'] }
  assert.equal((await take(mine.deps, dev('alice'))).outcome, 'already_mine')
})

test('משימה שנסגרה באמצע הפעולה: closed_during ולא "נלקחה"', async () => {
  const { w, deps } = world({ perms: { alice: 'write' } })
  w.hooks.closeAfterWrite = true
  const r = await take(deps, dev('alice'))
  assert.deepEqual([r.ok, r.outcome], [false, 'closed_during'])
})

test('כתיבה שנכשלה בצורה לא-ודאית: קריאה חוזרת מכריעה — נכתב: taken מאומת; לא נכתב: error עם uncertain', async () => {
  const wrote = world({ perms: { alice: 'write' } })
  wrote.w.hooks.failUncertain = 'wrote'
  assert.equal((await take(wrote.deps, dev('alice'))).outcome, 'taken')
  const notWrote = world({ perms: { alice: 'write' } })
  notWrote.w.hooks.failUncertain = 'no'
  const r = await take(notWrote.deps, dev('alice'))
  assert.deepEqual([r.ok, r.outcome, r.uncertain], [false, 'error', true])
})

test('הרשאה שנשללה בין הבדיקה לכתיבה (403 מ-#330): נשמרת בקשת claim במקום, ומסומן fellBackToClaim', async () => {
  const { w, deps, store } = world({ perms: { alice: 'write' } })
  w.hooks.forbid = true
  const r = await take(deps, dev('alice'))
  assert.deepEqual([r.ok, r.outcome, r.fellBackToClaim], [true, 'requested', true])
  assert.equal(w.assignees.length, 0)
  assert.equal((await store.list('claims')).length, 1)
})

test('מתנדב בלי תפקיד / בלי הרשאת triage — בקשת claim; חוזרת — already_requested; לא נכתב דבר ב-GitHub', async () => {
  for (const [actor, perms] of [[volunteer('vol'), { vol: 'write' }], [dev('vol'), { vol: 'read' }], [dev('vol'), {}]]) {
    const { w, deps, store } = world({ perms })
    const r1 = await take(deps, actor)
    assert.deepEqual([r1.ok, r1.outcome], [true, 'requested'])
    const r2 = await take(deps, actor)
    assert.equal(r2.outcome, 'already_requested')
    assert.equal(w.actions.length, 0)
    assert.equal((await store.list('claims')).length, 1, 'בקשה חוזרת אינה יוצרת כפילות')
  }
})

test('שתי בקשות claim בו-זמנית של אותו מתנדב — רשומה אחת (הוספה אטומית)', async () => {
  const { deps, store } = world({ perms: {} })
  const [a, b] = await Promise.all([take(deps, volunteer('vol')), take(deps, volunteer('vol'))])
  assert.equal((await store.list('claims')).length, 1)
  assert.deepEqual([a.ok, b.ok], [true, true])
})

test('ביטול: רק הבקשה שלי וכל עוד ממתינה; אחרי ביטול אפשר לבקש שוב; בקשה שהוכרעה — not_pending', async () => {
  const { deps } = world({ perms: { maint: 'write' } })
  await take(deps, volunteer('vol'))
  assert.equal((await cancelClaim(deps, { actor: volunteer('other'), repo: 'otzaria', number: 5 })).outcome, 'not_pending', 'אי אפשר לבטל בקשה של אחר')
  const c = await cancelClaim(deps, { actor: volunteer('vol'), repo: 'otzaria', number: 5 })
  assert.deepEqual([c.ok, c.outcome], [true, 'cancelled'])
  assert.equal((await cancelClaim(deps, { actor: volunteer('vol'), repo: 'otzaria', number: 5 })).outcome, 'not_pending')
  assert.equal((await take(deps, volunteer('vol'))).outcome, 'requested', 'ביטול אינו חוסם בקשה חדשה')
  await decideClaim(deps, { actor: dev('maint'), repo: 'otzaria', number: 5, claimant: 'vol', decision: 'approve' })
  assert.equal((await cancelClaim(deps, { actor: volunteer('vol'), repo: 'otzaria', number: 5 })).outcome, 'not_pending')
})

test('אישור claim: המאשר בעל הרשאה טרייה; מתבצע assign של המבקש עם ההרשאה של המאשר; בקשות אחרות מוחלפות', async () => {
  const { w, deps } = world({ perms: { maint: 'maintain' } })
  await take(deps, volunteer('vol1'))
  await take(deps, volunteer('vol2'))
  assert.equal((await listPendingClaims(deps, { nodeId: 'I_5' })).length, 2)
  const denied = await decideClaim(deps, { actor: dev('nobody'), repo: 'otzaria', number: 5, claimant: 'vol1', decision: 'approve' })
  assert.deepEqual([denied.ok, denied.outcome], [false, 'forbidden'])
  const noRole = await decideClaim(deps, { actor: { ...dev('maint'), siteRole: false }, repo: 'otzaria', number: 5, claimant: 'vol1', decision: 'approve' })
  assert.equal(noRole.outcome, 'forbidden')
  const ok = await decideClaim(deps, { actor: dev('maint'), repo: 'otzaria', number: 5, claimant: 'vol1', decision: 'approve' })
  assert.deepEqual([ok.ok, ok.outcome, ok.superseded], [true, 'approved', ['vol2']])
  assert.deepEqual(w.assignees, ['vol1'])
  assert.equal(w.actions.at(-1).assignee, 'vol1')
  assert.equal((await listPendingClaims(deps, { nodeId: 'I_5' })).length, 0)
})

test('אישור claim כשהמשימה כבר לא פנויה / נסגרה / ההרשאה של המאשר השתנתה — לא כותבים, והבקשה מסומנת בהתאם', async () => {
  const taken = world({ perms: { maint: 'write' } })
  await take(taken.deps, volunteer('vol'))
  taken.w.assignees = ['bob']
  const r1 = await decideClaim(taken.deps, { actor: dev('maint'), repo: 'otzaria', number: 5, claimant: 'vol', decision: 'approve' })
  assert.deepEqual([r1.outcome, taken.w.assignees], ['not_free', ['bob']])
  assert.equal((await taken.store.list('claims'))[0].value.status, 'superseded')
  const closed = world({ perms: { maint: 'write' } })
  await take(closed.deps, volunteer('vol'))
  closed.w.state = 'CLOSED'
  assert.equal((await decideClaim(closed.deps, { actor: dev('maint'), repo: 'otzaria', number: 5, claimant: 'vol', decision: 'approve' })).outcome, 'closed')
  assert.equal((await closed.store.list('claims'))[0].value.status, 'expired')
  const perm = world({ perms: { maint: 'write' } })
  await take(perm.deps, volunteer('vol'))
  perm.w.hooks.forbid = true
  const r3 = await decideClaim(perm.deps, { actor: dev('maint'), repo: 'otzaria', number: 5, claimant: 'vol', decision: 'approve' })
  assert.equal(r3.outcome, 'permission_changed')
  assert.equal((await perm.store.list('claims'))[0].value.status, 'pending', 'הבקשה נשארת לאישור של מי שכן מורשה')
})

test('דחייה: מסומנת עם החלטה; בקשה חדשה חסומה בתקופת צינון ומותרת אחריה', async () => {
  let now = Date.now()
  const { deps } = world({ perms: { maint: 'write' }, now: () => now })
  await take(deps, volunteer('vol'))
  const rej = await decideClaim(deps, { actor: dev('maint'), repo: 'otzaria', number: 5, claimant: 'vol', decision: 'reject', reason: 'לא מתאים' })
  assert.deepEqual([rej.ok, rej.outcome], [true, 'rejected'])
  assert.equal((await take(deps, volunteer('vol'))).outcome, 'claim_rejected')
  now += CLAIM_REJECT_COOLDOWN_MS + 1
  assert.equal((await take(deps, volunteer('vol'))).outcome, 'requested')
})

test('שחרור: משויך ישיר — unassign ואימות; לא משויך — already_released; שחרור של אחר דורש הרשאה; מתנדב מבקש שחרור לאישור', async () => {
  const { w, deps } = world({ assignees: ['alice', 'bob'], perms: { alice: 'write' } })
  const r = await releaseTask(deps, { actor: dev('alice'), repo: 'otzaria', number: 5 })
  assert.deepEqual([r.ok, r.outcome, w.assignees], [true, 'released', ['bob']])
  assert.equal((await releaseTask(deps, { actor: dev('alice'), repo: 'otzaria', number: 5 })).outcome, 'already_released')
  const other = await releaseTask(deps, { actor: volunteer('eve'), repo: 'otzaria', number: 5, assignee: 'bob' })
  assert.deepEqual([other.ok, other.outcome], [false, 'forbidden'])
  assert.deepEqual(w.assignees, ['bob'])
  const v = world({ assignees: ['vol'], perms: { maint: 'write' } })
  const req = await releaseTask(v.deps, { actor: volunteer('vol'), repo: 'otzaria', number: 5 })
  assert.equal(req.outcome, 'release_requested')
  assert.equal(v.w.actions.length, 0)
  const ok = await decideClaim(v.deps, { actor: dev('maint'), repo: 'otzaria', number: 5, claimant: 'vol', decision: 'approve', kind: 'release' })
  assert.deepEqual([ok.outcome, v.w.assignees], ['released', []])
})

test('dry-run: מחזיר תוכנית ולא כותב — לא ל-GitHub ולא בקשת claim ל-store', async () => {
  const direct = world({ perms: { alice: 'write' } })
  const r = await take(direct.deps, dev('alice'), { dryRun: true })
  assert.equal(r.outcome, 'would_take')
  assert.deepEqual(direct.w.assignees, [])
  assert.equal((await direct.store.list('intent')).length, 0)
  const claim = world({ perms: {} })
  assert.equal((await take(claim.deps, volunteer('vol'), { dryRun: true })).outcome, 'would_request')
  assert.equal((await claim.store.list('claims')).length, 0)
})

test('יומן: כל תוצאה מהותית נרשמת, ללא טוקנים', async () => {
  const { deps, store } = world({ perms: { alice: 'write' } })
  await take(deps, dev('alice'))
  const log = (await store.list('audit')).map((a) => a.value)
  assert.ok(log.some((e) => e.kind === 'claims' && e.outcome === 'taken' && e.actor === 'alice' && e.itemKey === 'otzaria#5'))
})

test('מתג פעולת assign כבוי (403 action_disabled): הודעה ברורה "כבויה באתר", לא "הפעולה נכשלה, בדקו ב-GitHub" ולא בקשת claim', async () => {
  const { w, deps, store } = world({ perms: { alice: 'triage' } })
  w.hooks.actionDisabled = true
  const r = await take(deps, dev('alice'))
  assert.deepEqual([r.ok, r.outcome], [false, 'action_disabled'])
  assert.match(r.message, /כבויה/)
  assert.doesNotMatch(r.message, /בדקו/)
  assert.deepEqual(w.assignees, [])
  assert.deepEqual(await listPendingClaims({ store }, { nodeId: 'I_5' }), [])
})

test('מתג פעולת unassign כבוי: שחרור ישיר מחזיר action_disabled באותה הודעה', async () => {
  const { w, deps } = world({ assignees: ['alice'], perms: { alice: 'triage' } })
  w.hooks.actionDisabled = true
  const r = await releaseTask(deps, { actor: dev('alice'), repo: 'otzaria', number: 5 })
  assert.deepEqual([r.ok, r.outcome], [false, 'action_disabled'])
})

test('מפתח idempotency בלי clientKey כולל את הפריט (repo#number); עם clientKey — לא תלוי בפריט', async () => {
  const keyOf = async (repo, clientKey) => {
    const { w, deps } = world({ perms: { maint: 'write' }, repo })
    await takeTask(deps, { actor: dev('maint'), repo, number: 5, clientKey })
    return w.actions[0].idempotencyKey
  }
  assert.notEqual(await keyOf('otzaria', undefined), await keyOf('otzaria-library', undefined))
  assert.equal(await keyOf('otzaria', undefined), await keyOf('otzaria', undefined), 'אותו פריט — אותו מפתח (ניסיון חוזר)')
  assert.equal(await keyOf('otzaria', 'client-key-1'), await keyOf('otzaria-library', 'client-key-1'))
})

test('תקרת בקשות claim ממתינות למשתמש: מעליה — too_many_claims; בקשה קיימת, בקשות של אחר ובקשות שהוכרעו אינן נספרות; ביטול מפנה מקום', async () => {
  const { deps, store } = world({ perms: {} })
  const seed = async (i, login, status, kind = 'take') => store.insertIfAbsent('claims', `N${i}:${login}:${kind}`, { nodeId: `N${i}`, claimant: login, kind, status })
  for (let i = 0; i < MAX_PENDING_CLAIMS_PER_USER - 2; i++) await seed(i, 'vol', 'pending')
  await seed(100, 'vol', 'rejected')
  await seed(101, 'vol', 'cancelled')
  for (let i = 200; i < 230; i++) await seed(i, 'other', 'pending')
  await seed(300, 'vol', 'pending', 'release') // release נספר יחד עם take
  assert.equal((await take(deps, volunteer('vol'))).outcome, 'requested', 'עדיין מתחת לתקרה (19 ממתינות)')
  const over = await take(deps, volunteer('vol'), { number: 5 })
  assert.equal(over.outcome, 'already_requested', 'בקשה קיימת אינה נחסמת')
  const { deps: d2 } = world({ perms: {} })
  d2.store = deps.store
  d2.github.loadIssueState = async () => ({ issueId: 'I_6', number: 6, repo: 'otzaria', repoOwner: 'Otzaria', state: 'OPEN', labels: [], assignees: [] })
  const blocked = await takeTask(d2, { actor: volunteer('vol'), repo: 'otzaria', number: 6 })
  assert.deepEqual([blocked.ok, blocked.outcome], [false, 'too_many_claims'])
  assert.equal(await store.get('claims', 'I_6:vol:take'), null, 'לא נשמרה רשומה')
  await cancelClaim(deps, { actor: volunteer('vol'), repo: 'otzaria', number: 5 })
  assert.equal((await takeTask(d2, { actor: volunteer('vol'), repo: 'otzaria', number: 6 })).outcome, 'requested')
})
