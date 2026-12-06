/**
 * העדפות אישיות של מרכז העבודה: תצוגות שמורות, קבוצות, מועדפים, עמודות וצפיפות (views.js). הרצה:
 * node --test src/lib/devhub/hub/views.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PREFS_LIMITS, defaultPrefs, parsePrefs, prefsKey, removeView, serializePrefs, upsertView } from './views.js'
import { normalizeScope } from './repoScope.js'
import { normalizeFilters } from './filters.js'
import { DEFAULT_SORT } from './sorting.js'

const state = (over = {}) => ({ scope: normalizeScope({ mode: 'repos', repos: ['otzaria'] }), filters: normalizeFilters({ labels: ['bug'] }), sort: [{ key: 'title', dir: 'asc' }], ...over })

test('ברירת מחדל: צפופה, בלי קבוצות ותצוגות', () => {
  const p = defaultPrefs()
  assert.equal(p.density, 'dense')
  assert.deepEqual(p.groups, [])
  assert.deepEqual(p.views, { issues: [], prs: [] })
  assert.deepEqual(p.favorites, [])
})

test('הלוך ושוב: serialize → parse משמר את ההעדפות', () => {
  let p = defaultPrefs()
  p = { ...p, density: 'expanded', favorites: ['otzaria'], groups: [{ id: 'g1', name: 'ליבה', repos: ['otzaria'] }] }
  p.views.issues = upsertView([], { name: 'באגים שלי', state: state() }, { makeId: () => 'v1' })
  assert.deepEqual(parsePrefs(serializePrefs(p)), p)
})

test('parsePrefs: JSON שבור, אובייקט זר או גדול מדי — ברירת מחדל, בלי זריקה', () => {
  assert.deepEqual(parsePrefs('{not json'), defaultPrefs())
  assert.deepEqual(parsePrefs('null'), defaultPrefs())
  assert.deepEqual(parsePrefs('[]'), defaultPrefs())
  assert.deepEqual(parsePrefs(undefined), defaultPrefs())
  assert.deepEqual(parsePrefs('x'.repeat(PREFS_LIMITS.bytes + 1)), defaultPrefs())
})

test('parsePrefs: שדות זרים נזרקים וערכים לא תקינים מתוקנים', () => {
  const p = parsePrefs(JSON.stringify({
    density: 'gigantic', admin: true, favorites: ['otzaria', '../etc', 3], groups: [{ id: 'bad id!', name: 'x', repos: ['a'] }, { id: 'ok', name: ' טוב ', repos: ['a', 'b'] }],
    views: { issues: [{ id: 'v1', name: 'תצוגה', state: { scope: { mode: 'sudo' }, filters: { state: 'x' }, sort: [{ key: 'zzz' }] } }, { id: 'v1', name: 'כפולה', state: {} }, 'junk'], prs: 'nope' },
    columns: { issues: { order: ['title', 'bogus'], hidden: ['bogus'] } },
  }))
  assert.equal(p.density, 'dense')
  assert.equal(Object.hasOwn(p, 'admin'), false)
  assert.deepEqual(p.favorites, ['otzaria'])
  assert.deepEqual(p.groups, [{ id: 'ok', name: 'טוב', repos: ['a', 'b'] }])
  assert.equal(p.views.issues.length, 1)
  assert.equal(p.views.issues[0].state.scope.mode, 'all')
  assert.equal(p.views.issues[0].state.filters.state, 'open')
  assert.deepEqual(p.views.issues[0].state.sort, [...DEFAULT_SORT])
  assert.deepEqual(p.views.prs, [])
  assert.ok(!p.columns.issues.order.includes('bogus'))
})

test('תצוגות שמורות: הוספה, עדכון לפי מזהה, הסרה, מגבלת כמות ושם', () => {
  let v = upsertView([], { name: '  שלי  ', state: state() }, { makeId: () => 'a' })
  assert.deepEqual(v.map((x) => [x.id, x.name]), [['a', 'שלי']])
  v = upsertView(v, { id: 'a', name: 'שלי 2', state: state({ sort: [{ key: 'repo', dir: 'asc' }] }) })
  assert.equal(v.length, 1)
  assert.equal(v[0].name, 'שלי 2')
  assert.deepEqual(v[0].state.sort, [{ key: 'repo', dir: 'asc' }])
  assert.throws(() => upsertView(v, { name: ' ', state: state() }), /name/)
  const full = Array.from({ length: PREFS_LIMITS.views }, (_, i) => ({ id: `v${i}`, name: `n${i}`, state: state() }))
  assert.throws(() => upsertView(full, { name: 'עוד', state: state() }), /limit/)
  assert.equal(upsertView([], { name: 'x'.repeat(200), state: state() }, { makeId: () => 'q' })[0].name.length, PREFS_LIMITS.nameLength)
  assert.deepEqual(removeView(v, 'a'), [])
  assert.equal(removeView(v, 'zzz'), v)
})

test('מפתח האחסון נפרד לכל משתמש (מחשב משותף), ולא כולל תווים חריגים', () => {
  assert.notEqual(prefsKey('user-1'), prefsKey('user-2'))
  assert.match(prefsKey('65f0a1b2c3d4e5f6a7b8c9d0'), /^devhub\.hub\.prefs\.v1:[A-Za-z0-9_-]+$/)
  assert.match(prefsKey('../../x y'), /^devhub\.hub\.prefs\.v1:[A-Za-z0-9_-]+$/)
  assert.match(prefsKey(null), /^devhub\.hub\.prefs\.v1:anonymous$/)
})
