/**
 * מצב המסך בכתובת (urlState.js) — §25: שמירה ב-URL בלי דליפה דרך כתובות משותפות. הרצה:
 * node --test src/lib/devhub/hub/urlState.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decodeHubState, defaultHubState, encodeHubState } from './urlState.js'
import { normalizeScope, resolveScope, buildRepoDescriptors } from './repoScope.js'
import { normalizeFilters } from './filters.js'

const isPublic = (name) => !/secret|private/i.test(name)
const enc = (patch, ctx = {}) => encodeHubState({ ...defaultHubState(), ...patch }, { isPublicRepo: isPublic, ...ctx })

test('מצב ברירת מחדל = כתובת ריקה', () => {
  assert.equal(enc({}), '')
  assert.deepEqual(decodeHubState(''), defaultHubState())
})

test('הלוך ושוב של מצב עשיר (מאגרים, מסננים, מיון, צפיפות)', () => {
  const state = {
    scope: normalizeScope({ mode: 'repos', repos: ['otzaria', 'otzaria-library'], includeArchived: true, activeOnly: true }),
    filters: normalizeFilters({ q: 'חיפוש מהיר', state: 'closed', assignees: ['@me', 'dev-b'], noAssignee: true, labels: ['bug', 'good first issue'], labelsMode: 'all', priorities: ['High', 'none'], versions: ['v1.10'], blocked: true, noPr: true, createdFrom: '2026-01-01', sources: ['agent'] }),
    sort: [{ key: 'updated', dir: 'desc' }, { key: 'priority', dir: 'asc' }],
    density: 'expanded',
  }
  const qs = encodeHubState(state, { isPublicRepo: isPublic })
  assert.deepEqual(decodeHubState(qs), state)
  assert.deepEqual(decodeHubState(`?${qs}`), state, 'מקבל גם סימן שאלה בראש')
  assert.deepEqual(decodeHubState(new URLSearchParams(qs)), state)
})

test('אין דליפה: מאגר פרטי לא נכתב לכתובת; אם כל הנבחרים פרטיים — ללא בחירת מאגרים', () => {
  const mixed = enc({ scope: normalizeScope({ mode: 'repos', repos: ['otzaria', 'secret-plan'] }) })
  assert.ok(!mixed.includes('secret'))
  assert.deepEqual(decodeHubState(mixed).scope.repos, ['otzaria'])
  const onlyPrivate = enc({ scope: normalizeScope({ mode: 'repos', repos: ['secret-plan', 'team-private'] }) })
  assert.equal(onlyPrivate, '')
})

test('אין דליפה: קבוצה אישית ומועדפים מורחבים למאגרים ציבוריים בלבד, בלי מזהה קבוצה', () => {
  const group = enc({ scope: normalizeScope({ mode: 'group', group: 'g-123' }) }, { resolvedRepos: ['otzaria', 'secret-plan'] })
  assert.ok(!group.includes('g-123') && !group.includes('secret'))
  assert.deepEqual(decodeHubState(group).scope, normalizeScope({ mode: 'repos', repos: ['otzaria'] }))
  const fav = enc({ scope: normalizeScope({ mode: 'favorites' }) }, { resolvedRepos: ['otzaria-library'] })
  assert.deepEqual(decodeHubState(fav).scope.repos, ['otzaria-library'])
})

test('אין דליפה: שם המשתמש של השולח לא נכתב; "@me" נשאר יחסי; "המאגרים שלי" יחסי', () => {
  const qs = enc({ scope: normalizeScope({ mode: 'mine' }), filters: normalizeFilters({ assignees: ['@me'] }) }, { viewerLogin: 'sender-login' })
  assert.ok(!qs.includes('sender-login'))
  assert.equal(decodeHubState(qs).scope.mode, 'mine')
  assert.deepEqual(decodeHubState(qs).filters.assignees, ['@me'])
})

test('פענוח קלט עוין: פרמטרים זרים, מצב group מכתובת, ערכים ארוכים — נזרקים או מנורמלים', () => {
  const d = decodeHubState('scope=group&group=abc&scope=sudo&evil=1&repos=../x,otzaria&state=bogus&label=' + 'x'.repeat(300) + '&sort=nope:asc,title:sideways&density=huge&blocked=maybe')
  assert.equal(d.scope.mode, 'repos')
  assert.deepEqual(d.scope.repos, ['otzaria'])
  assert.equal(d.filters.state, 'open')
  assert.deepEqual(d.filters.labels, [])
  assert.equal(d.filters.blocked, null)
  assert.deepEqual(d.sort, [{ key: 'title', dir: 'asc' }])
  assert.equal(d.density, defaultHubState().density)
  assert.equal(decodeHubState('scope=group&group=abc').scope.mode, 'all', 'קבוצה אישית לא ניתנת להפניה מכתובת')
  assert.equal(Object.hasOwn(d, 'evil'), false)
})

test('כתובת עם שם מאגר פרטי שהצופה אינו מורשה אליו — התוצאה זהה לשם שאינו קיים', () => {
  const org = new Map([['otzaria', { name: 'otzaria', private: false, archived: false }], ['secret-plan', { name: 'secret-plan', private: true, archived: false }]])
  const viewer = buildRepoDescriptors({ orgIndex: org, canSee: (n) => n === 'otzaria', catalogRepos: [] })
  const a = resolveScope(decodeHubState('repos=otzaria,secret-plan').scope, { descriptors: viewer })
  const b = resolveScope(decodeHubState('repos=otzaria,no-such-repo').scope, { descriptors: viewer })
  assert.deepEqual(a, b)
})

test('מסנן מצב PR וגרסה (ערכים עם פסיק ורווחים) נשמרים כפרמטרים חוזרים', () => {
  const state = { ...defaultHubState(), filters: normalizeFilters({ labels: ['a,b', 'עברית עם רווח'], versions: ['v1.0, final'] }) }
  assert.deepEqual(decodeHubState(encodeHubState(state, { isPublicRepo: isPublic })).filters.labels, ['a,b', 'עברית עם רווח'])
  assert.deepEqual(decodeHubState(encodeHubState(state, { isPublicRepo: isPublic })).filters.versions, ['v1.0, final'])
})
