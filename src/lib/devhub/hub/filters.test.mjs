/**
 * מנוע הסינון של כל ה-issues וכל ה-PR (filters.js) — §25 במפרט. הרצה: node --test src/lib/devhub/hub/filters.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_FILTERS, applyFilters, countActiveFilters, filterFacets, normalizeFilters } from './filters.js'
import { deriveItemVersion } from './versions.js'
import { makeIssue, makePr } from './testing/fixtures.js'

const ms = (title) => ({ title, dueOn: null, number: 1 })
const withMs = (title) => ({ milestone: ms(title), version: deriveItemVersion({ title }) })
const ids = (items) => items.map((i) => i.key)
const run = (items, f, ctx = {}) => ids(applyFilters(items, normalizeFilters(f), ctx))

const ISSUES = [
  makeIssue({ number: 1, title: 'באג בחיפוש', labels: ['bug'], assignees: ['dev-a'], priority: 'High', status: 'בעבודה', area: 'חיפוש', issueType: 'Bug', effort: 'S', ...withMs('v1.9'), maintainers: [{ login: 'Y-PLONI', inferred: true }], source: 'human', waitingOn: 'none' }),
  makeIssue({ number: 2, title: 'תכונה חדשה ל-PDF', labels: ['enhancement', 'good first issue'], assignees: [], priority: 'Low', status: 'מוכן לטיפול', area: 'PDF', issueType: 'Feature', effort: 'L', ...withMs('v1.10'), repoHe: 'אוצריא', source: 'automation' }),
  makeIssue({ number: 3, repo: 'otzaria-library', title: 'ספר חסר', labels: ['bug'], assignees: ['dev-b', 'dev-a'], priority: null, status: null, area: null, createdAt: '2026-09-15T10:00:00Z', updatedAt: '2026-09-20T10:00:00Z', blocked: true, linkedPrs: [{ key: 'otzaria-library#9', state: 'open', merged: false, draft: false, ci: 'failing' }], source: 'agent' }),
  makeIssue({ number: 4, title: 'נסגר', state: 'closed', stateReason: 'completed', closedAt: '2026-10-05T10:00:00Z', labels: [], linkedPrs: [{ key: 'otzaria#50', state: 'closed', merged: true, draft: false, ci: 'passing' }], author: null, source: 'unknown' }),
  makeIssue({ number: 5, title: 'טיוטה בעבודה', linkedPrs: [{ key: 'otzaria#51', state: 'open', merged: false, draft: true, ci: 'pending' }], assignees: ['dev-c'] }),
]
const PRS = [
  makePr({ number: 50, state: 'closed', merged: true, ci: 'passing' }),
  makePr({ number: 51, draft: true, ci: 'pending', waitingOn: 'author', author: 'dev-c', source: 'agent' }),
  makePr({ number: 52, ci: 'failing', waitingOn: 'author', reviewDecision: 'CHANGES_REQUESTED' }),
  makePr({ number: 53, state: 'closed', merged: false }),
]

test('ברירת מחדל: פתוחים בלבד', () => {
  assert.deepEqual(run(ISSUES, {}), ['otzaria#1', 'otzaria#2', 'otzaria-library#3', 'otzaria#5'])
  assert.deepEqual(run(ISSUES, { state: 'closed' }), ['otzaria#4'])
  assert.equal(run(ISSUES, { state: 'all' }).length, 5)
})

test('מצב PR: פתוחים / ממוזגים / נסגרו ללא מיזוג', () => {
  assert.deepEqual(run(PRS, { state: 'open' }), ['otzaria#51', 'otzaria#52'])
  assert.deepEqual(run(PRS, { state: 'merged' }), ['otzaria#50'])
  assert.deepEqual(run(PRS, { state: 'closed' }), ['otzaria#53'])
})

test('חיפוש בעברית ובאנגלית, כולל שם מאגר בעברית ומספר', () => {
  assert.deepEqual(run(ISSUES, { q: 'חיפוש' }), ['otzaria#1'])
  assert.deepEqual(run(ISSUES, { q: 'pdf' }), ['otzaria#2'])
  assert.deepEqual(run(ISSUES, { q: 'otzaria-library' }), ['otzaria-library#3'])
  assert.deepEqual(run(ISSUES, { q: '#2' }), ['otzaria#2'])
  assert.deepEqual(run(ISSUES, { q: 'אוצריא' }), ['otzaria#2'])
  assert.deepEqual(run(ISSUES, { q: 'good' }), ['otzaria#2'])
})

test('מטפל: כמה ערכים (או), ללא תלות באותיות; "ללא מטפל" לבד ובשילוב; @me', () => {
  assert.deepEqual(run(ISSUES, { assignees: ['DEV-B'] }), ['otzaria-library#3'])
  assert.deepEqual(run(ISSUES, { assignees: ['dev-a'] }), ['otzaria#1', 'otzaria-library#3'])
  assert.deepEqual(run(ISSUES, { assignees: ['dev-b', 'dev-c'] }), ['otzaria-library#3', 'otzaria#5'])
  assert.deepEqual(run(ISSUES, { noAssignee: true }), ['otzaria#2'])
  assert.deepEqual(run(ISSUES, { noAssignee: true, assignees: ['dev-c'] }), ['otzaria#2', 'otzaria#5'])
  assert.deepEqual(run(ISSUES, { assignees: ['@me'] }, { viewerLogin: 'Dev-A' }), ['otzaria#1', 'otzaria-library#3'])
  assert.deepEqual(run(ISSUES, { assignees: ['@me'] }, {}), [], 'בלי חשבון מקושר — "@me" אינו מתאים לשום דבר')
})

test('אחראי ניתוב (משוער), תוויות (כל אחת / כולן), סוג, תחום, Effort', () => {
  assert.deepEqual(run(ISSUES, { owners: ['y-ploni'] }), ['otzaria#1'])
  assert.deepEqual(run(ISSUES, { labels: ['bug', 'enhancement'] }), ['otzaria#1', 'otzaria#2', 'otzaria-library#3'])
  assert.deepEqual(run(ISSUES, { labels: ['bug', 'enhancement'], labelsMode: 'all' }), [])
  assert.deepEqual(run(ISSUES, { labels: ['enhancement', 'good first issue'], labelsMode: 'all' }), ['otzaria#2'])
  assert.deepEqual(run(ISSUES, { types: ['Feature'] }), ['otzaria#2'])
  assert.deepEqual(run(ISSUES, { areas: ['PDF', 'חיפוש'] }), ['otzaria#1', 'otzaria#2'])
  assert.deepEqual(run(ISSUES, { efforts: ['L'] }), ['otzaria#2'])
})

test('עדיפות, סטטוס, וגרסת יעד — כולל "בלי ערך" (none)', () => {
  assert.deepEqual(run(ISSUES, { priorities: ['High'] }), ['otzaria#1'])
  assert.deepEqual(run(ISSUES, { priorities: ['none'] }), ['otzaria-library#3', 'otzaria#5'])
  assert.deepEqual(run(ISSUES, { priorities: ['Low', 'none'] }), ['otzaria#2', 'otzaria-library#3', 'otzaria#5'])
  assert.deepEqual(run(ISSUES, { statuses: ['בעבודה'] }), ['otzaria#1'])
  assert.deepEqual(run(ISSUES, { statuses: ['none'] }), ['otzaria-library#3', 'otzaria#5'])
  assert.deepEqual(run(ISSUES, { versions: ['v1.10'] }), ['otzaria#2'])
  assert.deepEqual(run(ISSUES, { versions: ['none'] }), ['otzaria-library#3', 'otzaria#5'])
})

test('מצב PR של issue (אין / טיוטה / פתוח / ממוזג / נסגר) ומצב CI של ה-PR המקושר', () => {
  const all = { state: 'all' }
  assert.deepEqual(run(ISSUES, { ...all, prStates: ['none'] }), ['otzaria#1', 'otzaria#2'])
  assert.deepEqual(run(ISSUES, { ...all, prStates: ['draft'] }), ['otzaria#5'])
  assert.deepEqual(run(ISSUES, { ...all, prStates: ['open'] }), ['otzaria-library#3'])
  assert.deepEqual(run(ISSUES, { ...all, prStates: ['merged'] }), ['otzaria#4'])
  assert.deepEqual(run(ISSUES, { ...all, ciStates: ['failing'] }), ['otzaria-library#3'])
  assert.deepEqual(run(ISSUES, { ...all, ciStates: ['pending'] }), ['otzaria#5'])
  assert.deepEqual(run(ISSUES, { ...all, ciStates: ['passing'] }), [], 'PR ממוזג אינו נחשב ל-CI פעיל')
})

test('מצב PR ו-CI של PR עצמו', () => {
  const all = { state: 'all' }
  assert.deepEqual(run(PRS, { ...all, prStates: ['draft'] }), ['otzaria#51'])
  assert.deepEqual(run(PRS, { ...all, prStates: ['merged'] }), ['otzaria#50'])
  assert.deepEqual(run(PRS, { ...all, prStates: ['closed'] }), ['otzaria#53'])
  assert.deepEqual(run(PRS, { ...all, ciStates: ['failing'] }), ['otzaria#52'])
})

test('מקור, ממתין ל-, חסום, ללא PR', () => {
  assert.deepEqual(run(ISSUES, { sources: ['agent'] }), ['otzaria-library#3'])
  assert.deepEqual(run(ISSUES, { sources: ['unknown'], state: 'all' }), ['otzaria#4'])
  assert.deepEqual(run(ISSUES, { sources: ['human', 'automation'] }), ['otzaria#1', 'otzaria#2', 'otzaria#5'])
  assert.deepEqual(run(ISSUES, { waitingOn: ['none'] }), ['otzaria#1'])
  assert.deepEqual(run(ISSUES, { blocked: true }), ['otzaria-library#3'])
  assert.deepEqual(run(ISSUES, { blocked: false }), ['otzaria#1', 'otzaria#2', 'otzaria#5'])
  assert.deepEqual(run(ISSUES, { noPr: true }), ['otzaria#1', 'otzaria#2'])
  assert.deepEqual(run(PRS, { noPr: true, state: 'all' }).length, 4, '"ללא PR" חל על issues בלבד')
})

test('תאריכים: יצירה, עדכון וסגירה — גבולות כוללים (יום שלם, UTC)', () => {
  assert.deepEqual(run(ISSUES, { createdTo: '2026-09-15' }), ['otzaria-library#3'])
  assert.deepEqual(run(ISSUES, { createdFrom: '2026-09-16' }).includes('otzaria-library#3'), false)
  assert.deepEqual(run(ISSUES, { updatedFrom: '2026-11-10', updatedTo: '2026-11-10' }), ['otzaria#1', 'otzaria#2', 'otzaria#5'])
  assert.deepEqual(run(ISSUES, { state: 'closed', closedFrom: '2026-10-05', closedTo: '2026-10-05' }), ['otzaria#4'])
  assert.deepEqual(run(ISSUES, { state: 'closed', closedFrom: '2026-10-06' }), [])
})

test('כמה מסננים יחד: AND בין סוגים, OR בתוך סוג', () => {
  assert.deepEqual(run(ISSUES, { labels: ['bug'], assignees: ['dev-a'], priorities: ['High'] }), ['otzaria#1'])
  assert.deepEqual(run(ISSUES, { labels: ['bug'], assignees: ['dev-a'], priorities: ['Low'] }), [])
  assert.equal(countActiveFilters(normalizeFilters({ labels: ['bug'], assignees: ['dev-a'], q: 'x', state: 'open' })), 3)
  assert.equal(countActiveFilters(DEFAULT_FILTERS), 0)
})

test('normalizeFilters: קלט זר נזרק (מצב, תאריך לא חוקי, רשימות ארוכות, סוג שגוי)', () => {
  const n = normalizeFilters({ state: 'x', createdFrom: '2026-13-45', updatedTo: 'yesterday', labels: 'bug', assignees: ['ok', 7, '<script>'], blocked: 'yes', sources: ['human', 'martian'], q: 'a'.repeat(500) })
  assert.equal(n.state, 'open')
  assert.equal(n.createdFrom, null)
  assert.equal(n.updatedTo, null)
  assert.deepEqual(n.labels, [])
  assert.deepEqual(n.assignees, ['ok'])
  assert.equal(n.blocked, null)
  assert.deepEqual(n.sources, ['human'])
  assert.equal(n.q.length, 200)
  assert.deepEqual(normalizeFilters(null), DEFAULT_FILTERS)
  assert.equal(normalizeFilters({ labels: Array.from({ length: 200 }, (_, i) => `l${i}`) }).labels.length, 50)
})

test('סיכומי אפשרויות (פאצטים) נספרים רק מהפריטים שהועברו (כבר מסוננים להרשאה)', () => {
  const f = filterFacets(ISSUES.filter((i) => i.state === 'open'))
  assert.deepEqual(f.labels.find((x) => x.value === 'bug'), { value: 'bug', count: 2 })
  assert.deepEqual(f.priorities.map((x) => [x.value, x.count]), [['High', 1], ['Low', 1], ['none', 2]])
  assert.deepEqual(f.assignees.map((x) => x.value).sort(), ['dev-a', 'dev-b', 'dev-c'])
  assert.deepEqual(f.versions.map((x) => x.value), ['v1.9', 'v1.10', 'none'], 'גרסאות ממוינות לפי סדר גרסאות, לא לפי אלפבית')
  assert.deepEqual(f.sources.map((x) => [x.value, x.count]).sort(), [['agent', 1], ['automation', 1], ['human', 2]])
  assert.equal(f.owners[0].value, 'Y-PLONI')
})

test('פריטים בלי אחראי: owners=none מוצא אותם, משתלב עם אחראי מסוים, ונספר ברשימת האפשרויות', () => {
  assert.deepEqual(run(ISSUES, { owners: ['none'] }), ['otzaria#2', 'otzaria-library#3', 'otzaria#5'])
  assert.deepEqual(run(ISSUES, { owners: ['none', 'Y-PLONI'] }), ['otzaria#1', 'otzaria#2', 'otzaria-library#3', 'otzaria#5'])
  const { owners } = filterFacets(ISSUES)
  assert.deepEqual(owners, [{ value: 'Y-PLONI', count: 1 }, { value: 'none', count: 4 }])
})
