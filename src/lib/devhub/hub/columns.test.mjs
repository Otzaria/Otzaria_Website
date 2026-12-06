/**
 * עמודות הטבלאות (columns.js): §23 (issues) ו-§17 (PR) — הסתרה, סדר וצפיפות. הרצה: node --test src/lib/devhub/hub/columns.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { COLUMNS, defaultColumns, moveColumn, normalizeColumns, toggleColumn, visibleColumns } from './columns.js'
import { SORT_KEYS } from './sorting.js'

const ids = (kind) => COLUMNS[kind].map((c) => c.id)

test('עמודות מסך כל האיסויים לפי §23, בסדר המפרט', () => {
  const required = ['title', 'number', 'repoHe', 'repo', 'state', 'status', 'assignees', 'owner', 'labels', 'type', 'priority', 'effort', 'version', 'prs', 'prState', 'created', 'updated', 'waitingOn']
  assert.deepEqual(ids('issues').filter((id) => required.includes(id)), required)
})

test('עמודות מסך ה-PR לפי §17', () => {
  const required = ['title', 'repoHe', 'author', 'assignees', 'reviewers', 'draft', 'ci', 'review', 'conflicts', 'issues', 'dependsOn', 'version', 'waitingOn', 'idle', 'source']
  for (const id of required) assert.ok(ids('prs').includes(id), id)
})

test('כל עמודה ממוינת מפנה למפתח מיון קיים; לכל עמודה תווית בעברית', () => {
  for (const kind of ['issues', 'prs']) {
    for (const c of COLUMNS[kind]) {
      assert.ok(c.label && /[א-ת]/.test(c.label) || c.id === 'number', `${kind}.${c.id} label`)
      if (c.sortKey) assert.ok(Object.hasOwn(SORT_KEYS, c.sortKey), `${kind}.${c.id} -> ${c.sortKey}`)
    }
  }
})

test('ברירת מחדל: כותרת תמיד גלויה; חלק מהעמודות מוסתרות; הסדר = סדר המפרט', () => {
  const d = defaultColumns('issues')
  assert.deepEqual(d.order, ids('issues'))
  assert.ok(!d.hidden.includes('title'))
  assert.ok(d.hidden.includes('labels'))
  assert.deepEqual(visibleColumns('issues', d).map((c) => c.id).slice(0, 3), ['title', 'number', 'repoHe'])
})

test('הסתרה והצגה; העמודה הנעולה (כותרת) לא ניתנת להסתרה', () => {
  let c = defaultColumns('issues')
  c = toggleColumn('issues', c, 'labels')
  assert.ok(visibleColumns('issues', c).some((x) => x.id === 'labels'))
  c = toggleColumn('issues', c, 'labels')
  assert.ok(!visibleColumns('issues', c).some((x) => x.id === 'labels'))
  assert.deepEqual(toggleColumn('issues', c, 'title'), c)
  assert.deepEqual(toggleColumn('issues', c, 'no-such'), c)
})

test('שינוי סדר: הזזה קדימה ואחורה, בלי לצאת מהגבולות, והכותרת נשארת ראשונה', () => {
  let c = defaultColumns('issues')
  c = moveColumn('issues', c, 'repoHe', -1)
  assert.deepEqual(c.order.slice(0, 3), ['title', 'repoHe', 'number'])
  c = moveColumn('issues', c, 'repoHe', -5)
  assert.equal(c.order[0], 'title', 'עמודה לא עוברת לפני הכותרת')
  assert.equal(c.order[1], 'repoHe')
  const last = c.order.at(-1)
  assert.deepEqual(moveColumn('issues', c, last, 1), c)
})

test('normalizeColumns: מזהים זרים נזרקים, עמודה חדשה מצטרפת בסוף לפי ברירת המחדל', () => {
  const n = normalizeColumns('issues', { order: ['updated', 'bogus', 'title', 'updated'], hidden: ['title', 'bogus', 'number'] })
  assert.equal(n.order[0], 'updated')
  assert.equal(n.order.length, ids('issues').length)
  assert.ok(!n.order.includes('bogus'))
  assert.ok(n.hidden.includes('number'))
  assert.ok(!n.hidden.includes('title'))
  assert.ok(n.hidden.includes('labels'), 'עמודה שלא נשמרה — ברירת מחדל (מוסתרת)')
  assert.deepEqual(normalizeColumns('issues', null), defaultColumns('issues'))
  assert.deepEqual(normalizeColumns('prs', 'garbage'), defaultColumns('prs'))
})
