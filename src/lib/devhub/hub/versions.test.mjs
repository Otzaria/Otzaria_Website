/**
 * מיון לפי גרסת יעד (versions.js) — §26 במפרט. הרצה: node --test src/lib/devhub/hub/versions.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compareVersions, createTargetVersionComparator, deriveItemVersion, parseVersion } from './versions.js'

const v = (s) => parseVersion(s)
const sortedRaw = (items, opts) => [...items].sort(createTargetVersionComparator(items, opts)).map((i) => i.id)
const item = (id, repo, milestoneTitle, extra = {}) => ({
  id, repo,
  milestone: milestoneTitle ? { title: milestoneTitle, dueOn: extra.dueOn ?? null, number: 1 } : null,
  version: deriveItemVersion(milestoneTitle ? { title: milestoneTitle } : null, extra.orgVersion ?? null),
})

test('parseVersion: צורות נפוצות של Milestone', () => {
  assert.deepEqual(v('v1.10.0-rc.1'), { raw: '1.10.0-rc.1', product: null, major: 1, minor: 10, patch: 0, pre: ['rc', 1] })
  assert.equal(v('1.9').raw, '1.9.0')
  assert.deepEqual(v('2.0-beta').pre, ['beta'])
  assert.deepEqual(v('2.0 RC1').pre, ['rc', 1])
  assert.equal(v('otzaria 1.2.3').product, 'otzaria')
  assert.equal(v('v2').major, 2)
  assert.equal(v('1.0.0+build5').raw, '1.0.0')
  assert.deepEqual(v('גרסה 3.1 בטא 2').pre, ['beta', 2])
})

test('parseVersion: מה שאינו גרסה הוא null (לא ניחוש)', () => {
  for (const s of ['Backlog', 'Someday', '2026-12', 'Sprint 12', 'Q4', '', '   ', null, undefined, 42]) assert.equal(parseVersion(s), null, String(s))
})

test('compareVersions: 1.9 לפני 1.10, ו-2.0 שווה ל-2.0.0', () => {
  assert.ok(compareVersions(v('1.9'), v('1.10')) < 0)
  assert.ok(compareVersions(v('1.10'), v('1.9')) > 0)
  assert.equal(compareVersions(v('2.0'), v('2.0.0')), 0)
  assert.ok(compareVersions(v('1.2.9'), v('1.10.0')) < 0)
})

test('compareVersions: טרום-גרסה לפני הגרסה הסופית; alpha < beta < rc; rc.2 < rc.10', () => {
  assert.ok(compareVersions(v('2.0-beta'), v('2.0')) < 0)
  assert.ok(compareVersions(v('2.0-rc.1'), v('2.0')) < 0)
  assert.ok(compareVersions(v('2.0-alpha'), v('2.0-beta')) < 0)
  assert.ok(compareVersions(v('2.0-beta.2'), v('2.0-rc.1')) < 0)
  assert.ok(compareVersions(v('2.0-rc.2'), v('2.0-rc.10')) < 0)
  assert.ok(compareVersions(v('2.0-rc'), v('2.0-rc.1')) < 0)
  assert.ok(compareVersions(v('2.0-rc.9'), v('2.1-alpha')) < 0)
})

test('מיון בתוך מאגר אחד: 1.9, 1.10, 2.0-beta, 2.0; בלי גרסה בסוף', () => {
  const items = [
    item('none', 'otzaria', null), item('final', 'otzaria', '2.0'), item('b', 'otzaria', '1.10'),
    item('beta', 'otzaria', '2.0-beta'), item('a', 'otzaria', '1.9'),
  ]
  assert.deepEqual(sortedRaw(items), ['a', 'b', 'beta', 'final', 'none'])
})

test('Milestone שאינו גרסה: אחרי הגרסאות, לפי תאריך יעד, ולפני פריט בלי Milestone', () => {
  const items = [
    item('none', 'otzaria', null), item('late', 'otzaria', 'Backlog', { dueOn: '2027-01-01T00:00:00Z' }),
    item('ver', 'otzaria', '3.0'), item('soon', 'otzaria', 'Cleanup', { dueOn: '2026-12-31T00:00:00Z' }),
    item('nodate', 'otzaria', 'Someday'),
  ]
  assert.deepEqual(sortedRaw(items), ['ver', 'soon', 'late', 'nodate', 'none'])
})

test('סדרות גרסאות של מאגרים שונים אינן מושוות באופן עיוור', () => {
  // האתר בגרסה 0.5 ו-3.0; התוכנה בגרסה 1.9 ו-1.10. השוואה עיוורת (0.5 < 1.9 < 1.10 < 3.0) תפזר את הסדרות;
  // כאן כל מאגר מדורג בתוך הסדרה שלו (הגרסה הקרובה ביותר שלו ראשונה) והשוויון נשבר לפי שם המאגר.
  const items = [
    item('site-3.0', 'Otzaria_Website', '3.0'), item('app-1.10', 'otzaria', '1.10'),
    item('site-0.5', 'Otzaria_Website', '0.5'), item('app-1.9', 'otzaria', '1.9'),
  ]
  assert.deepEqual(sortedRaw(items), ['app-1.9', 'site-0.5', 'app-1.10', 'site-3.0'])
})

test('דירוג לפי כל הפריטים שהועברו, כך שסינון בצד הלקוח לא משנה את הסדר היחסי', () => {
  const universe = [item('a', 'otzaria', '1.9'), item('b', 'otzaria', '1.10'), item('c', 'otzaria', '1.11'), item('x', 'other', '9.0')]
  const cmp = createTargetVersionComparator(universe)
  assert.ok(cmp(universe[0], universe[1]) < 0)
  assert.ok(cmp(universe[1], universe[2]) < 0)
  // 1.10 הוא הדירוג השני במאגרו (אחרי 1.9), והמקום הראשון של "other" קודם לו
  assert.ok(cmp(universe[3], universe[1]) < 0)
})

test('גרסת יעד ארגונית משותפת: משווה בין מאגרים כשהוגדרה', () => {
  const items = [
    item('site-late', 'Otzaria_Website', '0.5', { orgVersion: '2.0' }),
    item('app-early', 'otzaria', '1.9', { orgVersion: '1.0' }),
    item('lib', 'otzaria-library', null, { orgVersion: '1.5' }),
  ]
  assert.deepEqual(sortedRaw(items), ['app-early', 'lib', 'site-late'])
})

test('מיון יורד: הגרסה המאוחרת קודם, אבל "בלי גרסה" נשאר בסוף', () => {
  const items = [item('none', 'otzaria', null), item('a', 'otzaria', '1.9'), item('b', 'otzaria', '1.10'), item('m', 'otzaria', 'Backlog')]
  assert.deepEqual(sortedRaw(items, { dir: 'desc' }), ['b', 'a', 'm', 'none'])
})

test('deriveItemVersion: Milestone שאינו גרסה, בלי גרסה ארגונית — null', () => {
  assert.equal(deriveItemVersion({ title: 'Backlog' }), null)
  assert.equal(deriveItemVersion(null), null)
  assert.equal(deriveItemVersion({ title: 'Backlog' }, '2.0').orgVersion, '2.0')
  assert.equal(deriveItemVersion({ title: 'otzaria v1.2' }).orgVersion, null)
})
