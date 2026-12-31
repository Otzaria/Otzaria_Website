// שכפול issue למאגר אחר: המקור נשאר, קישור דו-כיווני, תוויות מתאימות בלבד, בלי תגובות של אחרים ובלי מידע מוגן,
// בלי הודעות כפולות למדווח, ובלי שכפול כפול בניסיון חוזר.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryStore } from '../automation/store.js'
import { buildClonePlan, executeClone, scrubCloneText } from './clone.js'

const source = (o = {}) => ({
  repo: 'otzaria', number: 12, nodeId: 'I_12', title: 'ספר חסר בספרייה', url: 'https://github.com/Otzaria/otzaria/issues/12', state: 'open', visibility: 'public',
  body: 'הספר "תניא" חסר.\nמדווח: user@example.com\nראו #45\nתודה @someone',
  labels: ['bug', 'from-app', 'חיפוש', 'good first issue'], assignees: ['dev-a', 'dev-b'], milestone: 'v1.10.0', reportLink: { reportId: 'rep-77' }, ...o,
})
const target = (o = {}) => ({
  repo: 'otzaria-library', found: true, archived: false, issuesEnabled: true, visibility: 'public',
  labels: ['bug', 'from-app', 'good first issue', 'חיפוש'], assignableLogins: ['dev-a'], milestones: [{ title: 'ספרייה 2027', number: 3 }], ...o,
})
const plan = (o = {}) => buildClonePlan({ source: source(), target: target(), edits: {}, viewer: { login: 'maint' }, ...o })
const codes = (l) => l.map((x) => x.code)

test('הטיוטה: תוויות מתאימות בלבד (לא דיווח, לא סטטוס), מטפלים עם גישה בלבד, בלי milestone אוטומטי', () => {
  const p = plan({ source: source({ labelKinds: { bug: 'classification', 'good first issue': 'difficulty', 'חיפוש': 'area' } }) })
  assert.equal(p.ok, true)
  assert.deepEqual(p.draft.labels.sort(), ['bug', 'good first issue', 'חיפוש'].sort())
  assert.ok(p.dropped.labels.some((l) => l.name === 'from-app' && /דיווח/.test(l.reason)))
  assert.deepEqual(p.draft.assignees, ['dev-a'])
  assert.deepEqual(p.dropped.assignees.map((a) => a.login), ['dev-b'])
  assert.equal(p.draft.milestone, null)
  assert.ok(codes(p.warnings).includes('milestone_not_copied'))
})

test('גרסת יעד: נבחרת מהגרסאות של מאגר היעד בלבד', () => {
  const ok = plan({ edits: { milestoneTitle: 'ספרייה 2027' } })
  assert.deepEqual(ok.draft.milestone, { title: 'ספרייה 2027', number: 3 })
  const bad = plan({ edits: { milestoneTitle: 'v9' } })
  assert.equal(bad.ok, false)
  assert.ok(codes(bad.blockers).includes('milestone_missing'))
})

test('עריכה לפני יצירה: כותרת וגוף נערכים; תווית דיווח שנבחרה ידנית נדחית; מטפל בלי גישה — חוסם', () => {
  const p = plan({ edits: { title: 'להוסיף את הספר תניא', body: 'גוף חדש', labels: ['bug', 'from-app', 'auto-report'] } })
  assert.equal(p.draft.title, 'להוסיף את הספר תניא')
  assert.match(p.draft.body, /גוף חדש/)
  assert.deepEqual(p.draft.labels, ['bug'])
  assert.ok(p.dropped.labels.some((l) => l.name === 'auto-report'))
  const a = plan({ edits: { assignees: ['dev-b'] } })
  assert.ok(codes(a.blockers).includes('assignee_no_access'))
})

test('הגוף: שורת מקור עם קישור, הסימן המזהה בסוף, והמקור נשאר פתוח; אין קישור למדווח ואין מזהה דיווח', () => {
  const p = plan()
  assert.match(p.draft.body, /שוכפל מ-\[Otzaria\/otzaria#12\]\(https:\/\/github\.com\/Otzaria\/otzaria\/issues\/12\)/)
  assert.ok(p.draft.body.trimEnd().endsWith(p.marker))
  assert.match(p.marker, /^<!-- otzaria-clone:[0-9a-f]{32} -->$/)
  assert.doesNotMatch(p.draft.body, /rep-77/)
  assert.equal(p.draft.labels.includes('from-app'), false)
  assert.equal(p.sourceStays, true)
  assert.equal(p.copiesComments, false)
  assert.equal(p.copiesReporterLink, false)
  assert.equal(p.notifications.reporter, 'none')
})

test('הסרת מידע מוגן: מייל, טוקן, נתיב משתמש, הערות HTML (כולל סימן שכפול קודם), שורות מזהה דיווח; אזכורים מנוטרלים; #מספר מוחלף במאגר המקור', () => {
  const dirty = [
    'מייל: reporter@example.com',
    'token ghp_' + 'a'.repeat(36),
    'נתיב: C:\\Users\\Moshe\\AppData\\log.txt',
    '<!-- otzaria-clone:deadbeefdeadbeefdeadbeefdeadbeef -->',
    '<!-- hidden note -->',
    'reportId: rep-77',
    'מזהה דיווח: rep-77',
    'תודה @someone וגם @other-dev',
    'ראו #45 וגם Otzaria/otzaria-library#9',
  ].join('\n')
  const { text, removed } = scrubCloneText(dirty, { sourceRepo: 'otzaria' })
  assert.doesNotMatch(text, /reporter@example\.com/)
  assert.doesNotMatch(text, /ghp_/)
  assert.doesNotMatch(text, /Moshe/)
  assert.doesNotMatch(text, /<!--/)
  assert.doesNotMatch(text, /rep-77/)
  assert.match(text, /`@someone`/)
  assert.match(text, /`@other-dev`/)
  assert.match(text, /Otzaria\/otzaria#45/)
  assert.match(text, /Otzaria\/otzaria-library#9/)
  assert.equal(removed.hiddenComments, 2)
  assert.equal(removed.reportLines, 2)
  assert.equal(removed.mentions, 2)
  assert.equal(removed.personalData, true)
  assert.equal(scrubCloneText(text, { sourceRepo: 'otzaria' }).text, text, 'אידמפוטנטי')
})

test('חוסמים: יעד לא נמצא / ארכיון / Issues כבויים / אותו מאגר / פרטי לציבורי / כותרת ריקה או ארוכה', () => {
  assert.ok(codes(plan({ target: target({ found: false }) }).blockers).includes('target_missing'))
  assert.ok(codes(plan({ target: target({ archived: true }) }).blockers).includes('target_archived'))
  assert.ok(codes(plan({ target: target({ issuesEnabled: false }) }).blockers).includes('issues_disabled'))
  assert.ok(codes(plan({ target: target({ repo: 'otzaria' }) }).blockers).includes('same_repo'))
  assert.ok(codes(plan({ source: source({ visibility: 'private' }) }).blockers).includes('private_to_public'))
  assert.ok(codes(plan({ edits: { title: '   ' } }).blockers).includes('title_invalid'))
  assert.ok(codes(plan({ edits: { title: 'x'.repeat(257) } }).blockers).includes('title_invalid'))
})

test('שכפול קיים: חוסם שכפול נוסף למאגר היעד; ordinal שני (במפורש) מותר ומקבל מפתח אחר', () => {
  const again = plan({ existingClone: { number: 31, url: 'https://github.com/Otzaria/otzaria-library/issues/31' } })
  assert.ok(codes(again.blockers).includes('already_cloned'))
  const second = plan({ ordinal: 2 })
  assert.equal(second.ok, true)
  assert.notEqual(second.cloneKey, plan().cloneKey)
  assert.equal(plan().cloneKey, plan().cloneKey, 'יציב')
})

test('שכפול אינו טיפול בכפילויות דיווחים: ההסבר בתוכנית, וה-issue המקורי לא מסומן ככפילות', () => {
  const p = plan()
  assert.match(p.distinction, /כפילות/)
  assert.equal(p.draft.labels.includes('duplicate'), false)
  assert.deepEqual(p.steps.map((s) => s.id), ['create', 'link-back'])
})

// ===== ביצוע (GitHub מדומה) =====
function mockGithub({ failCommentOnce = false, failCreateAfterWrite = false } = {}) {
  const calls = []
  const issues = []
  const comments = []
  let commentFailed = false
  let createFailed = false
  return {
    calls, issues, comments,
    async createIssue(repo, payload) {
      calls.push(['createIssue', repo])
      const created = { id: 1000 + issues.length, nodeId: `I_new${issues.length}`, number: 31 + issues.length, url: `https://github.com/Otzaria/${repo}/issues/${31 + issues.length}`, body: payload.body, payload }
      issues.push(created)
      if (failCreateAfterWrite && !createFailed) { createFailed = true; throw Object.assign(new Error('socket hang up'), { status: 0 }) }
      return created
    },
    async commentOnIssue(repo, number, body) {
      calls.push(['commentOnIssue', repo, number])
      if (failCommentOnce && !commentFailed) { commentFailed = true; throw Object.assign(new Error('Bad gateway'), { status: 502 }) }
      comments.push({ repo, number, body })
      return { id: 1, url: 'c' }
    },
    async findIssueByMarker(repo, marker) { calls.push(['findIssueByMarker', repo]); return issues.find((i) => i.body.includes(marker)) ?? null },
    async findCommentByMarker(repo, number, marker) { calls.push(['findCommentByMarker', repo, number]); return comments.find((c) => c.repo === repo && c.number === number && c.body.includes(marker)) ? { id: 1 } : null },
  }
}
const ctx = () => { const clock = { t: Date.parse('2026-12-07T10:00:00Z') }; return { store: createMemoryStore({ now: () => clock.t }), clock, now: () => clock.t } }

test('ביצוע: issue חדש ביעד עם הטיוטה, ותגובה במקור עם הקישור; ריצה חוזרת באותו מפתח לא יוצרת דבר', async () => {
  const { store, now } = ctx()
  const github = mockGithub()
  const p = plan()
  const r1 = await executeClone({ plan: p, github, store, now })
  assert.equal(r1.state, 'done')
  assert.equal(r1.clone.number, 31)
  assert.equal(github.issues.length, 1)
  assert.equal(github.issues[0].payload.title, p.draft.title)
  assert.deepEqual(github.issues[0].payload.labels, p.draft.labels)
  assert.equal(github.comments.length, 1)
  assert.equal(github.comments[0].number, 12, 'התגובה על המקור')
  assert.match(github.comments[0].body, /otzaria-library#31/)
  assert.ok(github.comments[0].body.includes(`<!-- otzaria-clone-link:${p.cloneKey} -->`))
  const r2 = await executeClone({ plan: p, github, store, now })
  assert.equal(r2.state, 'replayed')
  assert.equal(github.issues.length, 1)
  assert.equal(github.comments.length, 1)
})

test('כישלון בתגובה אחרי היצירה: ההמשך לא יוצר issue שני — רק משלים את התגובה', async () => {
  const { store, clock, now } = ctx()
  const github = mockGithub({ failCommentOnce: true })
  const p = plan()
  const r1 = await executeClone({ plan: p, github, store, now })
  assert.equal(r1.state, 'partial')
  assert.equal(r1.clone.number, 31)
  assert.equal(github.issues.length, 1)
  clock.t += 6 * 60_000
  const r2 = await executeClone({ plan: p, github, store, now })
  assert.equal(r2.state, 'done')
  assert.equal(github.issues.length, 1, 'אין שכפול כפול')
  assert.equal(github.comments.length, 1)
})

test('נתק אחרי שה-issue נוצר בפועל: ההמשך מוצא אותו לפי הסימן ולא יוצר שוב', async () => {
  const { store, clock, now } = ctx()
  const github = mockGithub({ failCreateAfterWrite: true })
  const p = plan()
  const r1 = await executeClone({ plan: p, github, store, now })
  assert.equal(r1.state, 'partial')
  assert.equal(github.issues.length, 1)
  clock.t += 6 * 60_000
  const r2 = await executeClone({ plan: p, github, store, now })
  assert.equal(r2.state, 'done')
  assert.equal(github.issues.length, 1)
  assert.equal(r2.clone.number, 31)
  assert.equal(github.comments.length, 1)
})

test('שתי בקשות שכפול במקביל: issue אחד בלבד', async () => {
  const { store, now } = ctx()
  const github = mockGithub()
  const p = plan()
  const [a, b] = await Promise.all([executeClone({ plan: p, github, store, now, owner: 'a' }), executeClone({ plan: p, github, store, now, owner: 'b' })])
  assert.equal(github.issues.length, 1)
  assert.deepEqual([a.state, b.state].sort(), ['done', 'in_progress'])
})

test('תוכנית חסומה לא מבוצעת: אין קריאה ל-GitHub', async () => {
  const { store, now } = ctx()
  const github = mockGithub()
  const r = await executeClone({ plan: plan({ target: target({ issuesEnabled: false }) }), github, store, now })
  assert.equal(r.state, 'blocked')
  assert.equal(github.calls.length, 0)
})

test('changing a clone draft during partial resumption is a conflict', async () => {
  const store = createMemoryStore()
  const github = { createIssue: async () => ({ id: 1, number: 1, url: 'u' }), commentOnIssue: async () => { throw Object.assign(new Error('denied'), { status: 403 }) } }
  assert.equal((await executeClone({ plan: plan(), github, store })).state, 'partial')
  assert.equal((await executeClone({ plan: plan({ edits: { title: 'changed' } }), github, store })).state, 'conflict')
})

test('refreshing the editable clone body keeps exactly one provenance banner and marker', () => {
  const first = plan()
  const refreshed = plan({ edits: { title: first.draft.title, body: first.draft.body } })
  const repeated = plan({ edits: { title: refreshed.draft.title, body: refreshed.draft.body } })
  assert.equal(refreshed.draft.body, first.draft.body)
  assert.equal(repeated.draft.body, first.draft.body)
  assert.equal(repeated.planHash, first.planHash)
})

test('נראות: מקור פחות מגביל מהיעד חוסם (פרטי←פנימי/ציבורי, פנימי←ציבורי); ערך לא ידוע נחשב פרטי', () => {
  assert.ok(codes(plan({ source: source({ visibility: 'internal' }) }).blockers).includes('visibility_leak'))
  assert.ok(codes(plan({ source: source({ visibility: 'private' }), target: target({ visibility: 'internal' }) }).blockers).includes('visibility_leak'))
  assert.ok(codes(plan({ source: source({ visibility: undefined }) }).blockers).includes('visibility_leak'))
  assert.equal(plan({ source: source({ visibility: 'internal' }), target: target({ visibility: 'internal' }) }).ok, true)
  assert.equal(plan({ source: source({ visibility: 'internal' }), target: target({ visibility: 'private' }) }).ok, true)
})

test('ציבורי←פרטי / פנימי: ההערה במקור לא כוללת את שם המאגר, המספר או הקישור, ויש אזהרה', async () => {
  for (const visibility of ['private', 'internal']) {
    const p = plan({ target: target({ visibility }) })
    assert.equal(p.ok, true)
    assert.equal(p.linkBackRedacted, true)
    assert.ok(codes(p.warnings).includes('link_back_redacted'))
    const comments = []
    const gh = {
      createIssue: async () => ({ id: 1, number: 77, url: 'https://github.com/Otzaria/otzaria-library/issues/77', body: p.draft.body }),
      commentOnIssue: async (repo, n, text) => { comments.push(text); return { id: 9 } },
      findIssueByMarker: async () => null, findCommentByMarker: async () => null,
    }
    await executeClone({ plan: p, github: gh, store: createMemoryStore() })
    assert.equal(comments.length, 1)
    assert.doesNotMatch(comments[0], /otzaria-library|#77|issues\/77/)
    assert.match(comments[0], /<!-- otzaria-clone-link:/)
  }
  const same = plan()
  assert.equal(same.linkBackRedacted, false)
})
