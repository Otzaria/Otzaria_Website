/**
 * העדפות אישיות שנשמרות בחשבון (TASK §25): מסך ראשי מועדף וברירת מחדל לכל סוג (מאגרים, מסננים, מיון) מעבר למה שכבר ב-views.js.
 * parsePrefs מנרמל כל קלט (גם מהשרת). ההעדפות אינן מעניקות הרשאה: מאגר פרטי ששמור בהן מסונן מחדש מול מה שהצופה רואה
 * (resolveScope) בכל טעינה. הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HUB_HOMES, defaultPrefs, parsePrefs, serializePrefs } from './views.js'
import { buildRepoDescriptors, normalizeScope, resolveScope } from './repoScope.js'

test('ברירת מחדל: מסך ראשי hub, בלי ברירות מחדל לסוגים', () => {
  const p = defaultPrefs()
  assert.equal(p.home, 'hub')
  assert.equal(p.defaults.issues, null)
  assert.equal(p.defaults.prs, null)
})

test('home: רק מסך מוכר; אחר — hub', () => {
  assert.deepEqual([...HUB_HOMES], ['hub', 'issues', 'prs', 'mine', 'free-tasks'])
  for (const home of HUB_HOMES) assert.equal(parsePrefs({ home }).home, home)
  for (const bad of ['', 'admin', '../x', 5, null, ['issues'], { x: 1 }]) assert.equal(parsePrefs({ home: bad }).home, 'hub', JSON.stringify(bad))
})

test('defaults: מאגרים, מסננים ומיון מנורמלים; שדות זרים נזרקים; הלוך ושוב משמר', () => {
  const raw = { defaults: { issues: { scope: { mode: 'repos', repos: ['otzaria'] }, filters: { labels: ['bug'], evil: 1 }, sort: [{ key: 'title', dir: 'asc' }], extra: 'x' }, prs: 'nope', other: {} } }
  const p = parsePrefs(raw)
  assert.deepEqual(p.defaults.issues.scope, normalizeScope({ mode: 'repos', repos: ['otzaria'] }))
  assert.deepEqual(p.defaults.issues.sort, [{ key: 'title', dir: 'asc' }])
  assert.equal(p.defaults.issues.extra, undefined)
  assert.equal(p.defaults.issues.filters.evil, undefined)
  assert.equal(p.defaults.prs, null)
  assert.equal(p.defaults.other, undefined)
  assert.deepEqual(parsePrefs(serializePrefs(p)), p)
})

test('העדפות ישנות (בלי home / defaults) נטענות עם ברירות המחדל החדשות', () => {
  const p = parsePrefs({ v: 1, density: 'expanded', favorites: ['otzaria'] })
  assert.equal(p.density, 'expanded')
  assert.equal(p.home, 'hub')
  assert.equal(p.defaults.issues, null)
})

test('העדפות אינן מעניקות הרשאה: מאגר פרטי שנשמר בקבוצה / מועדפים / ברירת מחדל לא מופיע אצל מי שאינו רואה אותו', () => {
  const orgIndex = new Map([['otzaria', { name: 'otzaria', private: false, archived: false }], ['secret-repo', { name: 'secret-repo', private: true, archived: false }]])
  const prefs = parsePrefs({
    groups: [{ id: 'g1', name: 'קבוצה', repos: ['otzaria', 'secret-repo'] }],
    favorites: ['secret-repo', 'otzaria'],
    defaults: { issues: { scope: { mode: 'repos', repos: ['secret-repo'] } } },
  })
  const viewerWithout = buildRepoDescriptors({ orgIndex, canSee: (n) => n !== 'secret-repo' })
  const viewerWith = buildRepoDescriptors({ orgIndex, canSee: () => true })
  assert.deepEqual(resolveScope({ mode: 'group', group: 'g1' }, { descriptors: viewerWithout, groups: prefs.groups, favorites: prefs.favorites }).repos, ['otzaria'])
  assert.deepEqual(resolveScope({ mode: 'favorites' }, { descriptors: viewerWithout, groups: prefs.groups, favorites: prefs.favorites }).repos, ['otzaria'])
  assert.deepEqual(resolveScope(prefs.defaults.issues.scope, { descriptors: viewerWithout, groups: prefs.groups, favorites: prefs.favorites }).repos, [])
  assert.deepEqual(resolveScope(prefs.defaults.issues.scope, { descriptors: viewerWith, groups: prefs.groups, favorites: prefs.favorites }).repos, ['secret-repo'])
})
