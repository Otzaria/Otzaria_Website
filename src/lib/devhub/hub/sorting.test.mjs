/**
 * מיון רב-מפתחי עם מיון ברירת מחדל לפי גרסת יעד (sorting.js) — §26 במפרט. הרצה: node --test src/lib/devhub/hub/sorting.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_SORT, SORT_KEYS, normalizeSort, sortWorkItems, toggleSort } from './sorting.js'
import { deriveItemVersion } from './versions.js'
import { makeIssue, makePr } from './testing/fixtures.js'

const withMs = (title, extra = {}) => ({ milestone: title ? { title, dueOn: extra.dueOn ?? null, number: 1 } : null, version: deriveItemVersion(title ? { title } : null) })
const order = (items, spec) => sortWorkItems(items, spec).map((i) => i.key)

test('ברירת המחדל: גרסת יעד, אז עדיפות, אז מצב עבודה, אז תאריך (החדש קודם)', () => {
  assert.deepEqual(DEFAULT_SORT.map((s) => s.key), ['targetVersion', 'priority', 'workState', 'updated'])
  const items = [
    makeIssue({ number: 1, ...withMs('1.10'), priority: 'Urgent', updatedAt: '2026-11-30T00:00:00Z' }),
    makeIssue({ number: 2, ...withMs('1.9'), priority: 'Low', updatedAt: '2026-01-01T00:00:00Z' }),
    makeIssue({ number: 3, ...withMs('1.9'), priority: 'High', updatedAt: '2026-01-01T00:00:00Z' }),
    makeIssue({ number: 4, ...withMs('1.9'), priority: 'High', status: 'בעבודה', updatedAt: '2026-01-01T00:00:00Z' }),
    makeIssue({ number: 5, ...withMs('1.9'), priority: 'High', status: 'בעבודה', updatedAt: '2026-06-01T00:00:00Z' }),
    makeIssue({ number: 6, priority: 'Urgent', updatedAt: '2026-12-01T00:00:00Z' }),
  ]
  // 1.9 לפני 1.10 וגם אם נפתח/עודכן מוקדם יותר; בתוך 1.9: עדיפות; בעדיפות שווה: בעבודה לפני בלי סטטוס; אז העדכון האחרון;
  // פריט בלי גרסה (6) בסוף, אפילו שהוא דחוף וחדש
  assert.deepEqual(order(items), ['otzaria#5', 'otzaria#4', 'otzaria#3', 'otzaria#2', 'otzaria#1', 'otzaria#6'])
})

test('מיון משתמש: מפתח ראשי ומשני, וכיוון', () => {
  const items = [
    makeIssue({ number: 1, priority: 'Low', commentsCount: 5 }),
    makeIssue({ number: 2, priority: 'High', commentsCount: 5 }),
    makeIssue({ number: 3, priority: 'High', commentsCount: 9 }),
  ]
  assert.deepEqual(order(items, [{ key: 'comments', dir: 'desc' }, { key: 'priority', dir: 'asc' }]), ['otzaria#3', 'otzaria#2', 'otzaria#1'])
  assert.deepEqual(order(items, [{ key: 'priority', dir: 'desc' }, { key: 'number', dir: 'asc' }]), ['otzaria#1', 'otzaria#2', 'otzaria#3'])
})

test('ערך חסר תמיד בסוף, בכל כיוון', () => {
  const items = [makeIssue({ number: 1, priority: null }), makeIssue({ number: 2, priority: 'Low' }), makeIssue({ number: 3, priority: 'Urgent' })]
  assert.deepEqual(order(items, [{ key: 'priority', dir: 'asc' }]), ['otzaria#3', 'otzaria#2', 'otzaria#1'])
  assert.deepEqual(order(items, [{ key: 'priority', dir: 'desc' }]), ['otzaria#2', 'otzaria#3', 'otzaria#1'])
})

test('תיקו נפתר לפי מאגר ומספר (יציב ודטרמיניסטי)', () => {
  const items = [makeIssue({ number: 2, repo: 'b' }), makeIssue({ number: 1, repo: 'b' }), makeIssue({ number: 9, repo: 'a' })]
  assert.deepEqual(order(items, [{ key: 'priority', dir: 'asc' }]), ['a#9', 'b#1', 'b#2'])
})

test('סדרות גרסאות של מאגרים שונים לא מושוות עיוורת גם במיון המלא', () => {
  const items = [
    makeIssue({ number: 1, repo: 'site', ...withMs('3.0') }),
    makeIssue({ number: 2, repo: 'otzaria', ...withMs('1.10') }),
    makeIssue({ number: 3, repo: 'site', ...withMs('0.5') }),
    makeIssue({ number: 4, repo: 'otzaria', ...withMs('1.9') }),
  ]
  assert.deepEqual(order(items, [{ key: 'targetVersion', dir: 'asc' }]), ['otzaria#4', 'site#3', 'otzaria#2', 'site#1'])
})

test('מפתחות נוספים: כותרת בעברית, Effort S<M<L<XL, מצב עבודה לפי הזרימה, ממתין ל-, CI, זמן המתנה של PR', () => {
  const t = [makeIssue({ number: 1, title: 'תיקון' }), makeIssue({ number: 2, title: 'אוצר' }), makeIssue({ number: 3, title: 'באג' })]
  assert.deepEqual(order(t, [{ key: 'title', dir: 'asc' }]), ['otzaria#2', 'otzaria#3', 'otzaria#1'])
  const e = ['XL', 'S', 'L', 'M'].map((effort, i) => makeIssue({ number: i + 1, effort }))
  assert.deepEqual(order(e, [{ key: 'effort', dir: 'asc' }]).map((k) => e.find((x) => x.key === k).effort), ['S', 'M', 'L', 'XL'])
  const s = ['הושלם', 'בעבודה', 'ממתין לסיווג', 'בסקירה'].map((status, i) => makeIssue({ number: i + 1, status }))
  assert.deepEqual(order(s, [{ key: 'workState', dir: 'asc' }]).map((k) => s.find((x) => x.key === k).status), ['בעבודה', 'בסקירה', 'ממתין לסיווג', 'הושלם'])
  const prs = [makePr({ number: 1, ci: 'passing', idleDays: 1 }), makePr({ number: 2, ci: 'failing', idleDays: 9 }), makePr({ number: 3, ci: 'pending', idleDays: 4 })]
  assert.deepEqual(order(prs, [{ key: 'ci', dir: 'asc' }]), ['otzaria#2', 'otzaria#3', 'otzaria#1'])
  assert.deepEqual(order(prs, [{ key: 'idle', dir: 'desc' }]), ['otzaria#2', 'otzaria#3', 'otzaria#1'])
})

test('normalizeSort: מפתחות לא מוכרים וכפולים נזרקים, ריק — ברירת המחדל, מוגבל ל-4', () => {
  assert.deepEqual(normalizeSort(null), DEFAULT_SORT)
  assert.deepEqual(normalizeSort([{ key: 'nope' }]), DEFAULT_SORT)
  assert.deepEqual(normalizeSort([{ key: 'title', dir: 'sideways' }, { key: 'title', dir: 'desc' }, { key: 'repo' }]), [
    { key: 'title', dir: SORT_KEYS.title.defaultDir }, { key: 'repo', dir: SORT_KEYS.repo.defaultDir },
  ])
  assert.equal(normalizeSort(Object.keys(SORT_KEYS).map((key) => ({ key }))).length, 4)
})

test('המיון אינו משנה את הקלט', () => {
  const items = [makeIssue({ number: 2 }), makeIssue({ number: 1 })]
  const copy = [...items]
  sortWorkItems(items)
  assert.deepEqual(items, copy)
})

test('toggleSort: לחיצה על עמודה הופכת אותה לראשית (הקודמת הופכת למשנית), ולחיצה חוזרת הופכת כיוון', () => {
  const start = [{ key: 'priority', dir: 'asc' }, { key: 'updated', dir: 'desc' }]
  assert.deepEqual(toggleSort(start, 'title'), [{ key: 'title', dir: 'asc' }, { key: 'priority', dir: 'asc' }, { key: 'updated', dir: 'desc' }])
  assert.deepEqual(toggleSort(start, 'priority'), [{ key: 'priority', dir: 'desc' }, { key: 'updated', dir: 'desc' }])
  assert.deepEqual(toggleSort(start, 'updated'), [{ key: 'updated', dir: 'desc' }, { key: 'priority', dir: 'asc' }], 'עמודה משנית שנלחצה הופכת לראשית בכיוונה הנוכחי')
  assert.equal(toggleSort([{ key: 'a1' }], 'title').length >= 1, true)
  const four = [{ key: 'priority', dir: 'asc' }, { key: 'updated', dir: 'desc' }, { key: 'repo', dir: 'asc' }, { key: 'number', dir: 'asc' }]
  assert.equal(toggleSort(four, 'title').length, 4)
  assert.deepEqual(toggleSort(start, 'nope'), start)
})
