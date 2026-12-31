// פיצול משימה חוצת מאגרים: משימת אב נשמרת, משימות משנה במאגרים שונים (Sub-issues ותלויות נייטיביות), תצוגה מקדימה,
// כישלון חלקי בר-התאוששות בלי יתומים וכפילויות, התקדמות כוללת, וחסימת סגירה מוקדמת של האב.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryStore } from '../automation/store.js'
import { abandonRun } from './journal.js'
import { buildSplitPlan, computeSplitProgress, evaluateParentClose, executeSplit, guardParentClose, noteBody } from './split.js'

const parent = (o = {}) => ({ repo: 'otzaria', number: 100, nodeId: 'I_100', title: 'ספרייה חדשה: ייבוא וחיפוש', url: 'https://github.com/Otzaria/otzaria/issues/100', state: 'open', visibility: 'public', existingChildren: [], ...o })
const tgt = (o = {}) => ({ found: true, archived: false, issuesEnabled: true, visibility: 'public', labels: ['bug', 'enhancement'], assignableLogins: ['dev-a', 'dev-b'], milestones: [{ title: 'v1.11', number: 5 }], ...o })
const targets = (o = {}) => ({ otzaria: tgt(), 'otzaria-library': tgt(), OtzariaLinker: tgt({ assignableLogins: ['dev-b'] }), ...o })
const kids = () => [
  { key: 'lib', repo: 'otzaria-library', title: 'להוסיף את הספרים לספרייה', scope: 'להוסיף 12 ספרים חדשים.\nקשר: reporter@example.com', assignees: ['dev-a'], targetVersion: 'v1.11' },
  { key: 'app', repo: 'otzaria', title: 'לתמוך בייבוא בתוכנה', scope: 'מסך ייבוא חדש בתוכנה', assignees: ['dev-b'], dependsOn: ['lib'] },
  { key: 'link', repo: 'OtzariaLinker', title: 'ליצור קישורים לספרים החדשים', scope: 'הרצת הלינקר על הספרים', assignees: ['dev-b'], dependsOn: ['lib'] },
]
const plan = (o = {}) => buildSplitPlan({ parent: parent(), children: kids(), targets: targets(), requestKey: 'req-1', ...o })
const codes = (l) => l.map((x) => x.code)

test('תוכנית: סדר טופולוגי, תכולה לכל משימה, מטפלים וגרסת יעד לכל אחת, סימן מזהה, וקישור לאב בגוף', () => {
  const p = plan()
  assert.equal(p.ok, true)
  assert.deepEqual(p.order, ['lib', 'app', 'link'])
  const lib = p.children.find((c) => c.key === 'lib')
  assert.deepEqual(lib.assignees, ['dev-a'])
  assert.deepEqual(lib.milestone, { title: 'v1.11', number: 5 })
  assert.match(lib.body, /משימת משנה של \[Otzaria\/otzaria#100\]/)
  assert.match(lib.body, /12 ספרים חדשים/)
  assert.doesNotMatch(lib.body, /reporter@example\.com/, 'מידע אישי מוסר מהתכולה')
  assert.ok(lib.body.trimEnd().endsWith(lib.marker))
  assert.match(lib.marker, new RegExp(`^<!-- otzaria-split:${p.runId}:lib -->$`))
  assert.equal(p.parentStays, true)
  assert.deepEqual(p.progress, { total: 3, completed: 0, percent: 0 })
  assert.deepEqual(p.dependencies, [{ from: 'app', on: 'lib' }, { from: 'link', on: 'lib' }])
  assert.deepEqual(p.steps.map((s) => s.id), ['create:lib', 'create:app', 'create:link', 'attach:lib', 'attach:app', 'attach:link', 'block:app:lib', 'block:link:lib', 'note'])
})

test('חוסמים: פחות משתיים / יותר מ-10 משימות, אב סגור, יעד חסר או ללא Issues, תכולה ריקה, מטפל בלי גישה, גרסה לא קיימת', () => {
  assert.ok(codes(plan({ children: kids().slice(0, 1) }).blockers).includes('too_few_children'))
  const many = Array.from({ length: 11 }, (_, i) => ({ key: `k${i}`, repo: 'otzaria', title: `משימה ${i}`, scope: 'תכולה מפורטת', assignees: ['dev-a'] }))
  assert.ok(codes(plan({ children: many }).blockers).includes('too_many_children'))
  assert.ok(codes(plan({ parent: parent({ state: 'closed' }) }).blockers).includes('parent_closed'))
  assert.ok(codes(plan({ targets: targets({ 'otzaria-library': undefined }) }).blockers).includes('target_missing'))
  assert.ok(codes(plan({ targets: targets({ 'otzaria-library': tgt({ issuesEnabled: false }) }) }).blockers).includes('issues_disabled'))
  const noScope = kids(); noScope[0].scope = '  '
  assert.ok(codes(plan({ children: noScope }).blockers).includes('scope_missing'))
  const noAccess = kids(); noAccess[0].assignees = ['stranger']
  assert.ok(codes(plan({ children: noAccess }).blockers).includes('assignee_no_access'))
  const noVer = kids(); noVer[0].targetVersion = 'v9'
  assert.ok(codes(plan({ children: noVer }).blockers).includes('milestone_missing'))
})

test('תלויות: מחזוריות, תלות בעצמו ובמפתח לא מוכר — חוסמות', () => {
  const cyc = kids(); cyc[0].dependsOn = ['app']
  assert.ok(codes(plan({ children: cyc }).blockers).includes('dependency_cycle'))
  const self = kids(); self[1].dependsOn = ['app']
  assert.ok(codes(plan({ children: self }).blockers).includes('dependency_self'))
  const unk = kids(); unk[1].dependsOn = ['zzz']
  assert.ok(codes(plan({ children: unk }).blockers).includes('dependency_unknown'))
})

test('מניעת יצירה כפולה: כותרת זהה באותו מאגר, או משימת משנה קיימת של האב עם אותה כותרת ומאגר — חוסמות', () => {
  const dup = kids(); dup[1] = { ...dup[0], key: 'dup', dependsOn: [] }
  assert.ok(codes(plan({ children: dup }).blockers).includes('duplicate_child'))
  const exists = plan({ parent: parent({ existingChildren: [{ repo: 'otzaria-library', title: 'להוסיף את הספרים לספרייה', number: 41 }] }) })
  assert.ok(codes(exists.blockers).includes('child_exists'))
})

test('אזהרות: משימה בלי מטפל; אב פרטי עם משימת משנה במאגר ציבורי', () => {
  const none = kids(); none[2].assignees = []
  assert.ok(codes(plan({ children: none }).warnings).includes('no_assignee'))
  const mix = plan({ parent: parent({ visibility: 'private' }) })
  assert.ok(codes(mix.blockers).includes('visibility_mix'))
})

// ===== ביצוע (GitHub מדומה) =====
function mockGithub(fail = {}) {
  const calls = []
  const issues = []
  const attached = []
  const blocks = []
  const comments = []
  const used = new Set()
  const maybeFail = (kind, key, afterWrite = false) => {
    const f = fail[`${kind}:${key}`]
    if (f && !used.has(`${kind}:${key}`) && Boolean(f.afterWrite) === afterWrite) { used.add(`${kind}:${key}`); throw Object.assign(new Error(f.message || 'fail'), { status: f.status }) }
  }
  return {
    calls, issues, attached, blocks, comments,
    async createIssue(repo, payload) {
      const key = /otzaria-split:[0-9a-f]+:([\w-]+)/.exec(payload.body)?.[1]
      calls.push(`create:${key}`)
      maybeFail('create', key)
      const n = 200 + issues.length
      const created = { id: 9000 + issues.length, nodeId: `I_${n}`, number: n, url: `https://github.com/Otzaria/${repo}/issues/${n}`, body: payload.body, repo, key, payload }
      issues.push(created)
      maybeFail('create', key, true)
      return created
    },
    async addSubIssue(parentRepo, parentNumber, childId) {
      const c = issues.find((i) => i.id === childId)
      calls.push(`attach:${c.key}`)
      maybeFail('attach', c.key)
      if (!attached.includes(childId)) attached.push(childId)
      return { ok: true }
    },
    async addBlockedBy(repo, number, blockerId) {
      const blocked = issues.find((i) => i.number === number)
      const blocker = issues.find((i) => i.id === blockerId)
      calls.push(`block:${blocked.key}:${blocker.key}`)
      maybeFail('block', `${blocked.key}:${blocker.key}`)
      blocks.push([blocked.key, blocker.key])
      return { ok: true }
    },
    async commentOnIssue(repo, number, body) { calls.push('note'); maybeFail('note', 'x'); comments.push({ repo, number, body }); return { id: 1 } },
    async findIssueByMarker(repo, marker) { calls.push('find-issue'); return issues.find((i) => i.body.includes(marker)) ?? null },
    async findCommentByMarker(repo, number, marker) { calls.push('find-comment'); return comments.find((c) => c.body.includes(marker)) ? { id: 1 } : null },
  }
}
const ctx = () => { const clock = { t: Date.parse('2026-12-07T10:00:00Z') }; return { store: createMemoryStore({ now: () => clock.t }), clock, now: () => clock.t } }

test('ביצוע מלא: יוצר, מצרף כמשימות משנה, מגדיר תלויות ומוסיף הערת סיכום; ריצה חוזרת באותו מפתח לא עושה דבר', async () => {
  const { store, now } = ctx()
  const gh = mockGithub()
  const p = plan()
  const r = await executeSplit({ plan: p, github: gh, store, now })
  assert.equal(r.state, 'done')
  assert.equal(gh.issues.length, 3)
  assert.equal(gh.attached.length, 3)
  assert.deepEqual(gh.blocks.sort(), [['app', 'lib'], ['link', 'lib']].sort())
  assert.equal(gh.comments.length, 1)
  assert.equal(gh.comments[0].number, 100)
  assert.deepEqual(r.children.map((c) => c.status), ['attached', 'attached', 'attached'])
  assert.equal(gh.issues.find((i) => i.key === 'lib').payload.milestone, 5)
  const before = gh.calls.length
  const again = await executeSplit({ plan: p, github: gh, store, now })
  assert.equal(again.state, 'replayed')
  assert.equal(gh.calls.length, before)
})

test('כישלון חלקי: משימה אחת לא נוצרה — האחרות נוצרו ומצורפות; התלויות בה והסיכום ממתינים; המשך יוצר רק את החסר', async () => {
  const { store, clock, now } = ctx()
  const gh = mockGithub({ 'create:app': { status: 422, message: 'Validation Failed' } })
  const p = plan()
  const r1 = await executeSplit({ plan: p, github: gh, store, now })
  assert.equal(r1.state, 'partial')
  assert.equal(r1.resumable, true)
  assert.equal(gh.issues.length, 2, 'lib ו-link נוצרו')
  const status = Object.fromEntries(r1.children.map((c) => [c.key, c.status]))
  assert.deepEqual(status, { lib: 'attached', app: 'failed', link: 'attached' })
  assert.equal(gh.attached.length, 2, 'אין משימה יתומה: כל מה שנוצר מצורף')
  assert.deepEqual(gh.blocks, [['link', 'lib']], 'התלות של app ממתינה')
  assert.equal(gh.comments.length, 0, 'הסיכום רק אחרי הכול')
  clock.t += 6 * 60_000
  const r2 = await executeSplit({ plan: p, github: gh, store, now })
  assert.equal(r2.state, 'done')
  assert.equal(gh.issues.length, 3, 'בלי יצירה כפולה')
  assert.equal(gh.attached.length, 3)
  assert.equal(gh.comments.length, 1)
  assert.equal(gh.calls.filter((c) => c === 'create:lib').length, 1)
})

test('נוצרה אך הצירוף נכשל (502): המשימה "נוצרה ולא מצורפת"; המשך מצרף בלי ליצור שוב', async () => {
  const { store, clock, now } = ctx()
  const gh = mockGithub({ 'attach:app': { status: 502 } })
  const p = plan()
  const r1 = await executeSplit({ plan: p, github: gh, store, now })
  assert.equal(r1.state, 'partial')
  assert.equal(r1.children.find((c) => c.key === 'app').status, 'created_not_attached')
  clock.t += 6 * 60_000
  const r2 = await executeSplit({ plan: p, github: gh, store, now })
  assert.equal(r2.state, 'done')
  assert.equal(gh.issues.length, 3)
  assert.equal(gh.calls.filter((c) => c === 'create:app').length, 1)
})

test('נתק אחרי שמשימה נוצרה בפועל: ההמשך מוצא אותה לפי הסימן — בלי יצירה כפולה', async () => {
  const { store, clock, now } = ctx()
  const gh = mockGithub({ 'create:link': { status: 0, message: 'socket hang up', afterWrite: true } })
  const p = plan()
  const r1 = await executeSplit({ plan: p, github: gh, store, now })
  assert.equal(r1.state, 'partial')
  assert.equal(r1.children.find((c) => c.key === 'link').status, 'unknown')
  assert.equal(gh.issues.length, 3)
  clock.t += 6 * 60_000
  const r2 = await executeSplit({ plan: p, github: gh, store, now })
  assert.equal(r2.state, 'done')
  assert.equal(gh.issues.length, 3, 'לא נוצרה רביעית')
  assert.equal(gh.attached.length, 3)
})

test('ויתור על ריצה חלקית: מחזיר את מה שנוצר לטיפול ידני, בלי למחוק או לסגור דבר', async () => {
  const { store, now } = ctx()
  const gh = mockGithub({ 'create:app': { status: 422 } })
  const p = plan()
  await executeSplit({ plan: p, github: gh, store, now })
  const ab = await abandonRun({ store, runKey: `split:${p.runId}`, now })
  assert.equal(ab.ok, true)
  assert.deepEqual(ab.created.map((c) => c.id).sort(), ['attach:lib', 'attach:link', 'block:link:lib', 'create:lib', 'create:link'])
  const after = await executeSplit({ plan: p, github: gh, store, now })
  assert.equal(after.state, 'abandoned')
  assert.equal(gh.issues.length, 2)
})

test('שתי בקשות פיצול במקביל: ביצוע אחד, השנייה in_progress', async () => {
  const { store, now } = ctx()
  const gh = mockGithub()
  const p = plan()
  const [a, b] = await Promise.all([executeSplit({ plan: p, github: gh, store, now, owner: 'a' }), executeSplit({ plan: p, github: gh, store, now, owner: 'b' })])
  assert.deepEqual([a.state, b.state].sort(), ['done', 'in_progress'])
  assert.equal(gh.issues.length, 3)
})

test('תוכנית חסומה לא מבוצעת', async () => {
  const { store, now } = ctx()
  const gh = mockGithub()
  const r = await executeSplit({ plan: plan({ children: kids().slice(0, 1) }), github: gh, store, now })
  assert.equal(r.state, 'blocked')
  assert.equal(gh.calls.length, 0)
})

// ===== התקדמות וחסימת סגירה =====
const child = (o) => ({ key: 'a', repo: 'otzaria', number: 1, state: 'open', stateReason: null, ...o })

test('התקדמות כוללת: סגורות מתוך הכול, אחוזים, ומשימות חסומות שתלויות בפתוחות', () => {
  const p = computeSplitProgress([
    child({ key: 'lib', state: 'closed', stateReason: 'completed' }),
    child({ key: 'app', dependsOn: ['lib'] }),
    child({ key: 'link', dependsOn: ['app'] }),
    child({ key: 'doc', state: 'closed', stateReason: 'not_planned' }),
  ])
  assert.equal(p.total, 4)
  assert.equal(p.completed, 2)
  assert.equal(p.percent, 50)
  assert.deepEqual(p.open, ['app', 'link'])
  assert.deepEqual(p.blocked, ['link'])
  assert.deepEqual(p.notPlanned, ['doc'])
  assert.deepEqual(computeSplitProgress([]), { total: 0, completed: 0, percent: 0, open: [], blocked: [], notPlanned: [] })
})

test('סגירת האב: אסורה כל עוד יש משימות משנה פתוחות; מותרת כשכולן סגורות', () => {
  const open = evaluateParentClose({ parent: { state: 'open' }, children: [child({ key: 'a', state: 'closed' }), child({ key: 'b' })] })
  assert.equal(open.allowed, false)
  assert.deepEqual(open.openChildren, ['b'])
  assert.match(open.he, /משימות משנה פתוחות/)
  const done = evaluateParentClose({ parent: { state: 'open' }, children: [child({ key: 'a', state: 'closed' }), child({ key: 'b', state: 'closed', stateReason: 'not_planned' })] })
  assert.equal(done.allowed, true)
  assert.equal(evaluateParentClose({ parent: { state: 'open' }, children: [] }).allowed, true, 'אין משימות משנה — אין מה לחסום')
})

test('האב נסגר בידי מישהו כשיש משימות פתוחות: ההמלצה היא לפתוח מחדש עם הסבר (בפועל רק ב-dry-run כברירת מחדל)', () => {
  const g = guardParentClose({ parent: { state: 'closed', stateReason: 'completed' }, children: [child({ key: 'a', state: 'closed' }), child({ key: 'b' })] })
  assert.equal(g.action, 'reopen')
  assert.match(g.comment, /נפתח מחדש/)
  assert.deepEqual(g.openChildren, ['b'])
  assert.equal(guardParentClose({ parent: { state: 'open' }, children: [child()] }).action, 'none')
  assert.equal(guardParentClose({ parent: { state: 'closed' }, children: [child({ state: 'closed' })] }).action, 'none')
  assert.equal(guardParentClose({ parent: { state: 'closed', stateReason: 'not_planned' }, children: [child()] }).action, 'none', 'ביטול מכוון של האב — לא פותחים מחדש')
})

test('duplicate child keys cannot alias journal steps or dependency nodes', () => {
  const children = kids(); children[1].key = children[0].key
  assert.ok(codes(plan({ children }).blockers).includes('duplicate_key'))
})

test('a child already attached by this run allows resumption, unrelated duplicates still block', () => {
  const p = plan()
  const existing = { repo: p.children[0].repo, title: p.children[0].title, number: 50, body: p.children[0].body }
  assert.equal(plan({ parent: parent({ existingChildren: [existing] }) }).ok, true)
  assert.ok(codes(plan({ parent: parent({ existingChildren: [{ ...existing, body: 'unrelated' }] }) }).blockers).includes('child_exists'))
})

test('changed split payload under the same request key conflicts before any further writes', async () => {
  const store = createMemoryStore()
  const github = {
    createIssue: async () => ({ id: 1, number: 1, url: 'u' }),
    addSubIssue: async () => { throw Object.assign(new Error('denied'), { status: 403 }) },
    addBlockedBy: async () => ({}), commentOnIssue: async () => ({}),
  }
  assert.equal((await executeSplit({ plan: plan(), github, store })).state, 'partial')
  const changed = kids(); changed[1].dependsOn = []; changed[0].title = 'changed'
  let writes = 0
  assert.equal((await executeSplit({ plan: plan({ children: changed }), store, github: { createIssue: async () => { writes++ } } })).state, 'conflict')
  assert.equal(writes, 0)
})

test('אב ציבורי עם משימת משנה במאגר פרטי/פנימי: הערת הסיכום לא חושפת שם מאגר, מספר או כותרת, ויש אזהרה', () => {
  for (const visibility of ['private', 'internal']) {
    const p = plan({ targets: targets({ otzariaLinker: undefined, OtzariaLinker: tgt({ assignableLogins: ['dev-b'], visibility }) }) })
    assert.equal(p.ok, true)
    assert.ok(codes(p.warnings).includes('note_redacted'))
    const created = Object.fromEntries(p.order.map((k, i) => [k, { number: 200 + i, url: `https://github.com/Otzaria/x/issues/${200 + i}` }]))
    const note = noteBody(p, created)
    assert.doesNotMatch(note, /OtzariaLinker|ליצור קישורים לספרים החדשים/)
    assert.doesNotMatch(note, new RegExp(`#${200 + p.order.indexOf('link')}\\b`))
    assert.match(note, /להוסיף את הספרים לספרייה/, 'משימות במאגרים פתוחים כמו האב מופיעות כרגיל')
  }
})

test('אב פרטי עם משימת משנה ציבורית: חסימת visibility_mix; האב פרטי ומשימת המשנה פרטית — בלי הסתרה', () => {
  assert.ok(codes(plan({ parent: parent({ visibility: 'internal' }) }).blockers).includes('visibility_mix'))
  const allPrivate = plan({ parent: parent({ visibility: 'private' }), targets: targets({ otzaria: tgt({ visibility: 'private' }), 'otzaria-library': tgt({ visibility: 'private' }), OtzariaLinker: tgt({ visibility: 'private', assignableLogins: ['dev-b'] }) }) })
  assert.ok(!codes(allPrivate.warnings).includes('note_redacted'))
  assert.ok(!codes(allPrivate.warnings).includes('visibility_mix'))
})
