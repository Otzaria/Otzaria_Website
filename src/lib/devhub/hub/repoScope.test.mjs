/**
 * בורר המאגרים המשותף (repoScope.js) — §24 במפרט: הרשאות לפני תוצאות, שמות וספירות. הרצה:
 * node --test src/lib/devhub/hub/repoScope.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  GROUP_LIMITS, buildRepoDescriptors, clearRepos, normalizeScope, removeGroup, resolveScope, scopeFacets, searchRepos,
  selectRepos, toggleRepo, upsertGroup,
} from './repoScope.js'

const ORG = new Map(Object.entries({
  otzaria: { name: 'otzaria', private: false, archived: false },
  'otzaria-library': { name: 'otzaria-library', private: false, archived: false },
  'link-notes': { name: 'Link-Notes', private: false, archived: false },
  'old-tool': { name: 'old-tool', private: false, archived: true },
  'forked-lib': { name: 'forked-lib', private: false, archived: false },
  'secret-plan': { name: 'secret-plan', private: true, archived: false },
  'team-private': { name: 'team-private', private: true, archived: false },
}))
const CATALOG = [
  { repo: 'otzaria', heName: 'אוצריא', area: 'ליבת התוכנה', kind: 'פעיל', maintainersUnconfirmed: ['Y-PLONI', 'dev-b'] },
  { repo: 'otzaria-library', heName: 'ספריית אוצריא', area: 'ספרייה ונתונים', kind: 'פעיל', maintainersUnconfirmed: ['dev-b'] },
  { repo: 'Link-Notes', heName: 'מקשר הערות', area: 'קישורים', kind: 'פעיל/כלי עזר', maintainersUnconfirmed: [] },
  { repo: 'forked-lib', heName: '', area: '', kind: 'Fork', maintainersUnconfirmed: [] },
  { repo: 'only-in-catalog', heName: 'לא קיים בארגון', area: 'אתר', kind: 'פעיל', maintainersUnconfirmed: [] },
]
const allowed = (...names) => (name) => names.includes(String(name).toLowerCase())
const build = (canSee) => buildRepoDescriptors({ orgIndex: ORG, canSee, catalogRepos: CATALOG })
const PUBLIC_ONLY = allowed('otzaria', 'otzaria-library', 'link-notes', 'old-tool', 'forked-lib')
const EVERYTHING = allowed(...ORG.keys())
const names = (d) => d.map((x) => x.repo).sort()

test('מתארי מאגרים: מאגר פרטי שהצופה לא מורשה אליו לא מופיע בשום שדה או אפשרות', () => {
  const d = build(PUBLIC_ONLY)
  assert.deepEqual(names(d), ['Link-Notes', 'forked-lib', 'old-tool', 'otzaria', 'otzaria-library'])
  const json = JSON.stringify(d)
  assert.ok(!json.includes('secret-plan') && !json.includes('team-private'))
  assert.ok(!json.includes('only-in-catalog'), 'מאגר שרק בקטלוג ואינו קיים בארגון לא נחשב')
})

test('מתארי מאגרים: צופה מורשה רואה את הפרטי, ומטא-דאטה מהקטלוג מצטרף ללא תלות באותיות', () => {
  const d = build(EVERYTHING)
  assert.ok(names(d).includes('secret-plan'))
  const link = d.find((x) => x.repo === 'Link-Notes')
  assert.equal(link.heName, 'מקשר הערות')
  assert.equal(link.area, 'קישורים')
  assert.equal(link.active, true)
  const priv = d.find((x) => x.repo === 'secret-plan')
  assert.equal(priv.private, true)
  assert.equal(priv.active, true, 'מאגר בלי רשומת קטלוג ולא ארכיוני — פעיל (לא מסומן כלא-פעיל בלי ראיה)')
  assert.equal(d.find((x) => x.repo === 'old-tool').active, false)
  const fork = d.find((x) => x.repo === 'forked-lib')
  assert.equal(fork.fork, true)
  assert.equal(fork.active, false)
  assert.deepEqual(d.find((x) => x.repo === 'otzaria').maintainers, ['Y-PLONI', 'dev-b'])
})

test('resolveScope: כל המאגרים — בלי ארכיוניים כברירת מחדל; includeArchived מוסיף; activeOnly מסיר לא-פעילים', () => {
  const d = build(EVERYTHING)
  const r = (spec) => resolveScope(normalizeScope(spec), { descriptors: d }).repos
  assert.deepEqual(r({}), ['Link-Notes', 'forked-lib', 'otzaria', 'otzaria-library', 'secret-plan', 'team-private'])
  assert.ok(r({ includeArchived: true }).includes('old-tool'))
  assert.deepEqual(r({ activeOnly: true }), ['Link-Notes', 'otzaria', 'otzaria-library', 'secret-plan', 'team-private'])
})

test('resolveScope: שמות מפורשים נחתכים מול מה שנראה; שם לא מורשה זהה לשם שלא קיים', () => {
  const d = build(PUBLIC_ONLY)
  const withSecret = resolveScope(normalizeScope({ mode: 'repos', repos: ['OTZARIA', 'secret-plan'] }), { descriptors: d })
  const withGhost = resolveScope(normalizeScope({ mode: 'repos', repos: ['OTZARIA', 'no-such-repo'] }), { descriptors: d })
  assert.deepEqual(withSecret, withGhost, 'אין הבדל נצפה בין מאגר פרטי למאגר שלא קיים')
  assert.deepEqual(withSecret.repos, ['otzaria'])
  assert.ok(!JSON.stringify(withSecret).includes('secret-plan'))
  // בחירה מפורשת של מאגר ארכיוני נשמרת גם בלי includeArchived
  assert.deepEqual(resolveScope(normalizeScope({ mode: 'repos', repos: ['old-tool'] }), { descriptors: d }).repos, ['old-tool'])
})

test('resolveScope: מצב מאגרים בלי שום בחירה — ריק (לא "הכול")', () => {
  assert.deepEqual(resolveScope(normalizeScope({ mode: 'repos', repos: [] }), { descriptors: build(EVERYTHING) }).repos, [])
})

test('קבוצה אישית: חבר שכבר אינו נראה לצופה מוסר בשקט; קבוצה לא מוכרת — ריקה', () => {
  const d = build(PUBLIC_ONLY)
  const groups = [{ id: 'g1', name: 'שלי', repos: ['otzaria', 'secret-plan', 'link-notes'] }]
  const r = resolveScope(normalizeScope({ mode: 'group', group: 'g1' }), { descriptors: d, groups })
  assert.deepEqual(r.repos, ['Link-Notes', 'otzaria'])
  assert.deepEqual(resolveScope(normalizeScope({ mode: 'group', group: 'nope' }), { descriptors: d, groups }).repos, [])
})

test('לפי תחום ולפי מתחזק (משוער, ללא תלות באותיות), "שלי" ו"מועדפים"', () => {
  const d = build(EVERYTHING)
  const r = (spec, ctx = {}) => resolveScope(normalizeScope(spec), { descriptors: d, ...ctx }).repos
  assert.deepEqual(r({ mode: 'area', area: 'קישורים' }), ['Link-Notes'])
  assert.deepEqual(r({ mode: 'maintainer', maintainer: 'DEV-B' }), ['otzaria', 'otzaria-library'])
  assert.deepEqual(r({ mode: 'mine' }, { viewerLogin: 'y-ploni' }), ['otzaria'])
  assert.deepEqual(r({ mode: 'mine' }, {}), [], 'בלי חשבון GitHub מקושר אין "המאגרים שלי"')
  assert.deepEqual(r({ mode: 'favorites' }, { favorites: ['link-notes', 'secret-plan', 'ghost'] }), ['Link-Notes', 'secret-plan'])
  assert.deepEqual(r({ mode: 'area', area: null }), [])
})

test('בצופה בלי הרשאה: מועדפים, קבוצה ו"שלי" לא חושפים מאגר פרטי', () => {
  const d = build(PUBLIC_ONLY)
  const ctx = { descriptors: d, favorites: ['secret-plan'], groups: [{ id: 'g', name: 'x', repos: ['secret-plan'] }], viewerLogin: 'dev-b' }
  for (const spec of [{ mode: 'favorites' }, { mode: 'group', group: 'g' }, { mode: 'all' }, { mode: 'repos', repos: ['secret-plan'] }]) {
    assert.ok(!resolveScope(normalizeScope(spec), ctx).repos.includes('secret-plan'), spec.mode)
  }
})

test('חיפוש מאגרים בעברית ובאנגלית; ריק מחזיר הכול', () => {
  const d = build(EVERYTHING)
  assert.deepEqual(searchRepos(d, 'מקשר').map((x) => x.repo), ['Link-Notes'])
  assert.deepEqual(searchRepos(d, 'link').map((x) => x.repo), ['Link-Notes'])
  assert.deepEqual(searchRepos(d, 'LIBRARY').map((x) => x.repo), ['otzaria-library'])
  assert.deepEqual(searchRepos(d, 'ספריית').map((x) => x.repo), ['otzaria-library'])
  assert.equal(searchRepos(d, '').length, d.length)
  assert.deepEqual(searchRepos(d, 'zzz-nothing'), [])
})

test('בחירה מרובה, בחר הכל וניקוי', () => {
  let spec = normalizeScope({})
  spec = toggleRepo(spec, 'otzaria')
  assert.deepEqual([spec.mode, spec.repos], ['repos', ['otzaria']])
  spec = toggleRepo(spec, 'link-notes')
  assert.deepEqual(spec.repos, ['otzaria', 'link-notes'])
  spec = toggleRepo(spec, 'OTZARIA')
  assert.deepEqual(spec.repos, ['link-notes'], 'ביטול סימון לא תלוי באותיות')
  spec = selectRepos(spec, ['a', 'b', 'a'])
  assert.deepEqual(spec.repos, ['a', 'b'])
  spec = clearRepos(spec)
  assert.deepEqual([spec.mode, spec.repos], ['repos', []])
})

test('normalizeScope: ערכים זרים נזרקים (מצב לא מוכר, שמות לא חוקיים, מספר רב מדי)', () => {
  const n = normalizeScope({ mode: 'sudo', repos: ['ok', '../etc', 'a b', 5, 'x'.repeat(101)], activeOnly: 'yes', area: 3 })
  assert.equal(n.mode, 'all')
  assert.deepEqual(n.repos, ['ok'])
  assert.equal(n.activeOnly, false)
  assert.equal(n.area, null)
  assert.equal(normalizeScope({ mode: 'repos', repos: Array.from({ length: 500 }, (_, i) => `r${i}`) }).repos.length, 200)
  assert.deepEqual(normalizeScope(null), normalizeScope({}))
})

test('סיכומי צדדים (תחום, מתחזק) מחושבים רק ממה שנראה לצופה', () => {
  const pub = scopeFacets(build(PUBLIC_ONLY))
  const full = scopeFacets(build(EVERYTHING))
  assert.deepEqual(pub.areas.find((a) => a.value === 'ליבת התוכנה'), { value: 'ליבת התוכנה', count: 1 })
  assert.equal(pub.maintainers.find((m) => m.value === 'dev-b').count, 2)
  // מאגר פרטי בלי תחום לא מוסיף ספירה לשום תחום, ולא יוצר ערך
  assert.deepEqual(pub.areas, full.areas)
  assert.equal(pub.total, 5)
  assert.equal(full.total, 7)
})

test('קבוצות אישיות: שמירה, עדכון לפי מזהה, חיתוך מול הנראה, ומגבלות', () => {
  const d = build(PUBLIC_ONLY)
  let groups = []
  groups = upsertGroup(groups, { name: '  ליבה  ', repos: ['otzaria', 'OTZARIA', 'secret-plan'] }, d, { makeId: () => 'g1' })
  assert.deepEqual(groups, [{ id: 'g1', name: 'ליבה', repos: ['otzaria'] }], 'מאגר פרטי לא נשמר בקבוצה, וכפילויות מתאחדות')
  groups = upsertGroup(groups, { id: 'g1', name: 'ליבה 2', repos: ['link-notes'] }, d)
  assert.deepEqual(groups, [{ id: 'g1', name: 'ליבה 2', repos: ['Link-Notes'] }])
  assert.throws(() => upsertGroup(groups, { name: '   ', repos: ['otzaria'] }, d), /name/)
  assert.throws(() => upsertGroup(groups, { name: 'ריקה', repos: ['secret-plan'] }, d), /repos/)
  assert.equal(upsertGroup([], { name: 'x'.repeat(100), repos: ['otzaria'] }, d, { makeId: () => 'q' })[0].name.length, GROUP_LIMITS.nameLength)
  const full = Array.from({ length: GROUP_LIMITS.groups }, (_, i) => ({ id: `g${i}`, name: `n${i}`, repos: ['otzaria'] }))
  assert.throws(() => upsertGroup(full, { name: 'עוד', repos: ['otzaria'] }, d), /limit/)
  assert.deepEqual(removeGroup(groups, 'g1'), [])
  assert.deepEqual(removeGroup(groups, 'zzz'), groups)
})
