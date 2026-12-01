/**
 * סינון ומיון רשימות GitHub (listFilters.js). הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchesItem, sortItems, repoOptions, sortOptions } from './listFilters.js'
import { repoHebrewNames, maintainersByRepo } from './catalog.js'

const items = [
  { repo: 'otzaria', number: 10, title: 'קריסה בחיפוש המתקדם', author: 'dev-a', labels: ['bug'], updatedAt: '2026-11-20', createdAt: '2026-10-01', comments: 1, idleDays: 3, ageDays: 50 },
  { repo: 'otzaria-library', number: 7, title: 'Typo in book', author: 'dev-b', labels: ['good first issue'], updatedAt: '2026-11-25', createdAt: '2026-11-01', comments: 5, idleDays: 9, ageDays: 20 },
]

test('matchesItem: עברית עם אות שימוש בטקסט, שם עברי של מאגר, תווית, כותב ומספר', () => {
  const names = { 'otzaria-library': 'ספריית אוצריא' }
  assert.ok(matchesItem(items[0], 'חיפוש'))
  assert.ok(matchesItem(items[1], 'ספרית', names))
  assert.ok(matchesItem(items[1], 'good first'))
  assert.ok(matchesItem(items[0], 'dev-a'))
  assert.ok(matchesItem(items[0], '#10'))
  assert.ok(matchesItem(items[0], '10'))
  assert.ok(!matchesItem(items[0], '#1'))
  assert.ok(matchesItem(items[0], ''))
})

test('sortItems: לפי עדכון, יצירה, תגובות, בטלה וגיל — בלי לשנות את המקור', () => {
  const nums = (k) => sortItems(items, k).map((i) => i.number)
  assert.deepEqual(nums('updated'), [7, 10])
  assert.deepEqual(nums('created'), [7, 10])
  assert.deepEqual(nums('oldest'), [10, 7])
  assert.deepEqual(nums('comments'), [7, 10])
  assert.deepEqual(nums('idle'), [7, 10])
  assert.deepEqual(nums('age'), [10, 7])
  assert.deepEqual(nums('nope'), [10, 7])
  assert.equal(items[0].number, 10)
  assert.deepEqual(sortOptions(['idle']), [{ value: 'idle', label: 'הכי הרבה זמן בלי שינוי' }])
})

test('repoOptions: מונה ושם עברי עם שם המאגר כרמז', () => {
  assert.deepEqual(repoOptions(items, { otzaria: 'תוכנת אוצריא' }), [
    { value: 'otzaria', label: 'תוכנת אוצריא', hint: 'otzaria', count: 1 },
    { value: 'otzaria-library', label: 'otzaria-library', hint: undefined, count: 1 },
  ])
})

test('repoHebrewNames / maintainersByRepo מהקטלוג', () => {
  const repos = [{ repo: 'a', heName: 'א', maintainersUnconfirmed: ['m'] }, { repo: 'b', heName: '', maintainersUnconfirmed: [] }]
  assert.deepEqual(repoHebrewNames(repos), { a: 'א' })
  assert.deepEqual(maintainersByRepo(repos), { a: ['m'] })
})

test('filterItems: מאגר, תחום, עדיפות, מצב ותווית יחד עם חיפוש; "none" = בלי ערך', async () => {
  const { filterItems, valueOptions } = await import('./listFilters.js')
  const rows = [
    { repo: 'otzaria', number: 1, title: 'א', labels: ['bug'], area: 'PDF', priority: 'High', status: 'בעבודה' },
    { repo: 'otzaria', number: 2, title: 'ב', labels: [], area: 'חיפוש', priority: null, status: null },
    { repo: 'OtzariaLinker', number: 3, title: 'ג', labels: ['bug'], area: 'קישורים', priority: 'Low', status: 'מוכן לטיפול' },
  ]
  const nums = (f) => filterItems(rows, f).map((r) => r.number)
  assert.deepEqual(nums({}), [1, 2, 3])
  assert.deepEqual(nums({ repo: 'otzaria' }), [1, 2])
  assert.deepEqual(nums({ area: 'PDF' }), [1])
  assert.deepEqual(nums({ priority: 'Low' }), [3])
  assert.deepEqual(nums({ priority: 'none' }), [2])
  assert.deepEqual(nums({ status: 'none' }), [2])
  assert.deepEqual(nums({ status: 'בעבודה', label: 'bug' }), [1])
  assert.deepEqual(nums({ label: 'bug', q: 'ג' }), [3])
  // אפשרויות לבורר עם מונה, כולל "בלי ערך"
  assert.deepEqual(valueOptions(rows, 'priority', { order: ['Urgent', 'High', 'Medium', 'Low'], labelOf: (v) => v.toLowerCase(), noneLabel: 'בלי עדיפות' }), [
    { value: 'High', label: 'high', count: 1 }, { value: 'Low', label: 'low', count: 1 }, { value: 'none', label: 'בלי עדיפות', count: 1 },
  ])
})

test('sortItems priority: דחוף קודם, בלי עדיפות בסוף', () => {
  const rows = [{ number: 1, priority: null }, { number: 2, priority: 'Low' }, { number: 3, priority: 'Urgent' }]
  assert.deepEqual(sortItems(rows, 'priority').map((r) => r.number), [3, 2, 1])
})
