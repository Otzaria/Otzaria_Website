/**
 * לשוניות "המשימות שלי" ו"ה-PRs שלי" (mineTabs.js) + תמונת המצב של דף הבית (overview.js): הגדרות הלשוניות, ההשוואה בלי תלות
 * באותיות, הספירות (רק למצב שנטען), והמספרים בדף הבית מול אותם כללים. טהור — בלי רשת.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeIssue, makePr } from './testing/fixtures.js'
import { defaultMineTabId, mineTabById, mineTabsFor, normalizeMineTab, tabCounts, tabPredicate } from './mineTabs.js'
import { buildOverview } from './overview.js'
import { applyFilters, normalizeFilters } from './filters.js'
import { decodeHubState } from './urlState.js'

const ME = 'Dev-Me'
const rows = (kind, tabId, items) => items.filter(tabPredicate(kind, tabId, 'dev-me')).map((i) => i.number)

test('לשוניות המשימות: פתוחות / משותפות / חסומות / ממתינות לפעולה שלי / עם PR / לפי גרסת יעד', () => {
  const items = [
    makeIssue({ number: 1, assignees: [ME], waitingOn: 'none' }),
    makeIssue({ number: 2, assignees: [ME, 'other'], waitingOn: 'none' }),
    makeIssue({ number: 3, assignees: [ME], blocked: true, waitingOn: 'none' }),
    makeIssue({ number: 4, assignees: [ME], waitingOn: 'author', linkedPrs: [{ key: 'otzaria#9', state: 'open', merged: false, draft: false, ci: 'failing' }] }),
    makeIssue({ number: 5, assignees: [ME], waitingOn: 'reviewer', milestone: { title: 'v1.9.0', number: 1 }, linkedPrs: [{ key: 'otzaria#10', state: 'open', merged: false, draft: false, ci: 'passing' }] }),
    makeIssue({ number: 6, assignees: ['other'] }),
    makeIssue({ number: 7, assignees: [ME], state: 'closed', waitingOn: 'none' }),
  ]
  const open = items.filter((i) => i.state === 'open')
  assert.deepEqual(rows('issues', 'open', open), [1, 2, 3, 4, 5])
  assert.deepEqual(rows('issues', 'done', items.filter((i) => i.state === 'closed')), [7], 'הלשונית "הושלמו" נשענת על מצב "סגור" שנטען מהשרת')
  assert.equal(mineTabById('issues', 'done').serverState, 'closed')
  assert.deepEqual(rows('issues', 'shared', open), [2])
  assert.deepEqual(rows('issues', 'blocked', open), [3])
  assert.deepEqual(rows('issues', 'awaiting', open), [1, 2, 4], 'חסומה ו"ממתינה לסוקר" אינן אצלי')
  assert.deepEqual(rows('issues', 'with-pr', open), [4, 5])
  assert.deepEqual(rows('issues', 'by-version', open), [5])
  assert.equal(mineTabById('issues', 'by-version').sort[0].key, 'targetVersion')
})

test('לשוניות ה-PR: מחבר, מוקצה, ביקשו ממני לסקור, ממתין לתיקון שלי, מאגרים באחריותי (משוער)', () => {
  const prs = [
    makePr({ number: 1, author: 'dev-me', waitingOn: 'reviewer' }),
    makePr({ number: 2, author: 'x', assignees: [ME], waitingOn: 'author' }),
    makePr({ number: 3, author: 'x', requestedReviewers: ['DEV-ME'] }),
    makePr({ number: 4, author: ME, waitingOn: 'author', draft: true }),
    makePr({ number: 5, author: 'x', maintainers: [{ login: 'dev-me', inferred: true }] }),
  ]
  assert.deepEqual(rows('prs', 'authored', prs), [1, 4])
  assert.deepEqual(rows('prs', 'assigned', prs), [2])
  assert.deepEqual(rows('prs', 'review-requested', prs), [3])
  assert.deepEqual(rows('prs', 'awaiting-fix', prs), [2, 4])
  assert.deepEqual(rows('prs', 'my-repos', prs), [5])
  assert.ok(!mineTabsFor('prs').some((t) => /עוקב/.test(t.label)), 'אין לשונית מעקב — אין יכולת כזו')
})

test('בלי חשבון מקושר אין שורות בשום לשונית; מזהה לשונית לא תקין חוזר לברירת המחדל', () => {
  assert.equal(makeIssue({ assignees: [ME] }) && tabPredicate('issues', 'open', null)(makeIssue({ assignees: [ME] })), false)
  assert.equal(normalizeMineTab('issues', 'evil'), defaultMineTabId('issues'))
  assert.equal(normalizeMineTab('prs', 'awaiting-fix'), 'awaiting-fix')
  assert.equal(normalizeMineTab('prs', undefined), 'authored')
  assert.equal(tabPredicate('issues', 'nope', 'x')(makeIssue({ assignees: ['x'] })), false)
})

test('ספירות: רק ללשוניות שמצבן זהה למה שנטען; "הושלמו" ללא ספירה כשנטענו פתוחים', () => {
  const items = [makeIssue({ number: 1, assignees: [ME] }), makeIssue({ number: 2, assignees: [ME, 'o'] })]
  const open = tabCounts('issues', items, { loadedState: 'open', viewerLogin: 'dev-me' })
  assert.equal(open.open, 2); assert.equal(open.shared, 1); assert.equal(open.done, null)
  const closed = tabCounts('issues', items, { loadedState: 'closed', viewerLogin: 'dev-me' })
  assert.equal(closed.done, 2); assert.equal(closed.open, null)
  assert.equal(tabCounts('issues', items, { loadedState: 'open', viewerLogin: null }).open, null)
})

test('אותם מסננים של המסך הכללי חלים על הלשונית (שילוב עם מסנן עדיפות)', () => {
  const items = [makeIssue({ number: 1, assignees: [ME], priority: 'High' }), makeIssue({ number: 2, assignees: [ME], priority: 'Low' })]
  const mine = items.filter(tabPredicate('issues', 'open', 'dev-me'))
  const f = normalizeFilters({ priorities: ['High'] })
  assert.deepEqual(applyFilters(mine, f, { viewerLogin: 'dev-me' }).map((i) => i.number), [1])
})

test('תמונת מצב: ספירות לפי אותם כללים, וקישורים למסכים', () => {
  const issues = [
    makeIssue({ number: 1, status: 'ממתין לסיווג', waitingOn: 'triage' }),
    makeIssue({ number: 2 }),
    makeIssue({ number: 3, labels: ['good first issue'] }),
    makeIssue({ number: 4, blocked: true }),
    makeIssue({ number: 5, assignees: ['dev-me'], waitingOn: 'none' }),
    makeIssue({ number: 6, state: 'closed' }),
  ]
  const prs = [
    makePr({ number: 10, waitingOn: 'reviewer', requestedReviewers: ['dev-me'] }),
    makePr({ number: 11, ci: 'failing', waitingOn: 'author', author: 'dev-me' }),
    makePr({ number: 12, mergeable: 'CONFLICTING', waitingOn: 'author' }),
    makePr({ number: 13, draft: true, ci: 'failing', waitingOn: 'author' }),
    makePr({ number: 14, state: 'closed', merged: true }),
  ]
  const o = buildOverview({ issues, prs, viewerLogin: 'dev-me' })
  const by = Object.fromEntries(o.metrics.map((m) => [m.id, m]))
  assert.equal(by.untriaged.count, 1)
  assert.equal(by.free.count, 2, 'פנויות: 2 ו-3 (4 חסומה, 1 ממתינה לסיווג, 5 משויכת)')
  assert.equal(by.review.count, 1)
  assert.equal(by['failing-ci'].count, 1, 'טיוטה לא נספרת')
  assert.equal(by.conflicts.count, 1)
  assert.equal(by['awaiting-me'].count, 1 + 1 + 1, 'משימה 5 + PR 10 לסקירה + PR 11 לתיקון')
  assert.match(by.untriaged.href, /\/issues\?status=/)
  assert.equal(by.free.href, '/library/developers/free-tasks')
  assert.equal(o.partial, false)
})

test('תמונת מצב בלי חשבון מקושר: "ממתינים לי" לא מחושב (null) ולא 0', () => {
  const o = buildOverview({ issues: [makeIssue()], prs: [], viewerLogin: null })
  const m = o.metrics.find((x) => x.id === 'awaiting-me')
  assert.equal(m.count, null)
  assert.match(m.note, /חשבון GitHub מקושר/)
})

test('תמונת מצב כשסוג אחד לא נטען: המדדים התלויים בו "לא זמין" (null) ולא 0, והתמונה מסומנת חלקית', () => {
  const noPrs = buildOverview({ issues: [makeIssue()], prs: [], viewerLogin: 'dev-me', missing: ['prs'] })
  const by = (o) => Object.fromEntries(o.metrics.map((m) => [m.id, m.count]))
  assert.deepEqual([by(noPrs).review, by(noPrs)['failing-ci'], by(noPrs).conflicts, by(noPrs)['awaiting-me']], [null, null, null, null])
  assert.equal(typeof by(noPrs).untriaged, 'number')
  assert.equal(noPrs.partial, true)
  const noIssues = buildOverview({ issues: [], prs: [], viewerLogin: null, missing: ['issues'] })
  assert.deepEqual([by(noIssues).untriaged, by(noIssues).free, by(noIssues).review], [null, null, 0])
})

test('כל אריח שהקישור שלו מסנן PR מראה במסך בדיוק את מה שנספר בו (טיוטה עם בדיקות שנכשלו אינה נספרת ואינה מוצגת)', () => {
  const prs = [makePr({ number: 1, ci: 'failing' }), makePr({ number: 2, ci: 'failing', draft: true }), makePr({ number: 3, ci: 'passing' })]
  const tile = buildOverview({ issues: [], prs }).metrics.find((m) => m.id === 'failing-ci')
  const shown = applyFilters(prs, decodeHubState(new URL(tile.href, 'https://x').searchParams).filters)
  assert.equal(shown.length, tile.count)
  assert.equal(tile.count, 1)
})
