/**
 * טעינת מסך כל ה-issues / כל ה-PR בשרת (loader.js): ההרשאה לפני הטעינה, השמות והספירות. הרצה:
 * node --test src/lib/devhub/hub/loader.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadHubScreen, parseServerParams, toSearchParams } from './loader.js'
import { createRepoAccess } from '../visibility.js'
import { createFakeGithub } from '../testing/fakeGithub.js'
import { issueNode, prNode } from './testing/fixtures.js'

const NOW = Date.parse('2026-12-01T00:00:00Z')
const REPOS = [
  { name: 'otzaria', private: false, archived: false },
  { name: 'old-tool', private: false, archived: true },
  { name: 'forked-lib', private: false, archived: false },
  { name: 'secret-plan', private: true, archived: false },
]
const CATALOG = [
  { repo: 'otzaria', heName: 'אוצריא', area: 'ליבת התוכנה', kind: 'פעיל', maintainersUnconfirmed: ['Y-PLONI'] },
  { repo: 'forked-lib', heName: '', area: '', kind: 'Fork', maintainersUnconfirmed: [] },
]

function setup({ login = null, permission = 'none' } = {}) {
  const issuesByRepo = Object.fromEntries(REPOS.map((r) => [r.name, [issueNode({ id: `I_${r.name}`, number: 1, title: `issue in ${r.name}`, repository: { name: r.name } })]]))
  const gh = createFakeGithub({
    rest: { '/orgs/Otzaria/repos': REPOS },
    status: { '/repos/Otzaria/secret-plan/collaborators/': { status: 200, data: { permission } } },
    graphql: async (query, vars) => {
      const nodes = query.includes('issues(first') ? issuesByRepo[vars.name] : [prNode({ id: `PR_${vars.name}`, number: 5, repository: { name: vars.name, isPrivate: false } })]
      const conn = { totalCount: nodes.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes }
      return { repository: query.includes('issues(first') ? { issues: conn } : { pullRequests: conn } }
    },
  })
  const access = createRepoAccess({ github: gh, org: 'Otzaria', login })
  return { gh, access }
}
const load = (s, over = {}) => loadHubScreen({ github: s.gh, access: s.access, org: 'Otzaria', catalogRepos: CATALOG, kind: 'issues', searchParams: '', now: NOW, ...over })
const queriedRepos = (gh) => [...new Set(gh.calls.filter((c) => c.kind === 'graphql').map((c) => c.variables.name))].sort()

test('צופה בלי חשבון מקושר: אין בקשה, שם, ספירה או פריט של מאגר פרטי; ארכיוני אינו נטען ו-fork כן נטען כברירת מחדל', async () => {
  const s = setup()
  const r = await load(s)
  assert.deepEqual(queriedRepos(s.gh), ['forked-lib', 'otzaria'])
  assert.deepEqual(r.items.map((i) => i.repo).sort(), ['forked-lib', 'otzaria'])
  assert.deepEqual(r.repos.map((x) => x.repo).sort(), ['forked-lib', 'otzaria'])
  assert.ok(!JSON.stringify(r).includes('secret-plan'), 'המאגר הפרטי לא מופיע בשום מקום בתשובה')
  assert.deepEqual(r.descriptors.map((d) => d.repo).sort(), ['forked-lib', 'old-tool', 'otzaria'], 'בורר המאגרים מציג מה שנראה, גם אם לא נטען')
})

test('צופה עם הרשאה במאגר הפרטי רואה ונטען גם אותו', async () => {
  const s = setup({ login: 'dev-a', permission: 'write' })
  const r = await load(s)
  assert.deepEqual(queriedRepos(s.gh), ['forked-lib', 'otzaria', 'secret-plan'])
  assert.ok(r.items.some((i) => i.repo === 'secret-plan'))
})

test('צופה עם חשבון אך בלי הרשאה במאגר הפרטי: כמו בלי חשבון', async () => {
  const s = setup({ login: 'stranger', permission: 'none' })
  const r = await load(s)
  assert.deepEqual(queriedRepos(s.gh), ['forked-lib', 'otzaria'])
  assert.ok(!JSON.stringify(r).includes('secret-plan'))
})

test('archived=1 מוסיף מאגרים ארכיוניים לטעינה; fork נטען תמיד', async () => {
  const s = setup()
  const r = await load(s, { searchParams: 'archived=1' })
  assert.deepEqual(queriedRepos(s.gh), ['forked-lib', 'old-tool', 'otzaria'])
  assert.equal(r.serverState.includeArchived, true)
  assert.ok(r.items.some((i) => i.repo === 'forked-lib'))
})

test('מצב המסך ההתחלתי נקרא מהכתובת, והמצב בשרת לפי סוג המסך', async () => {
  const s = setup()
  const r = await load(s, { searchParams: 'state=closed&label=bug&sort=title:asc&density=expanded' })
  assert.equal(r.serverState.state, 'closed')
  assert.deepEqual(r.initialState.filters.labels, ['bug'])
  assert.deepEqual(r.initialState.sort, [{ key: 'title', dir: 'asc' }])
  assert.equal(r.initialState.density, 'expanded')
  assert.deepEqual(s.gh.calls.find((c) => c.kind === 'graphql').variables.states, ['CLOSED'])
})

test('מסך PR: מצב merged תקף רק ל-PR; ב-issues הוא חוזר ל-"פתוחים"', () => {
  assert.equal(parseServerParams('issues', 'state=merged').state, 'open')
  assert.equal(parseServerParams('prs', 'state=merged').state, 'merged')
  assert.equal(parseServerParams('prs', 'state=bogus').state, 'open')
  assert.equal(parseServerParams('issues', 'state=all').state, 'all')
})

test('מסך PR נטען עם PR בלבד', async () => {
  const s = setup()
  const r = await load(s, { kind: 'prs' })
  assert.ok(r.items.every((i) => i.kind === 'pr'))
})

test('כשל בקריאת רשימת המאגרים של הארגון נזרק (הדף מציג שגיאה, לא רשימה ריקה כשלמה)', async () => {
  const gh = createFakeGithub({ rest: { '/orgs/Otzaria/repos': new Error('down') } })
  const access = createRepoAccess({ github: gh, org: 'Otzaria', login: null })
  await assert.rejects(() => loadHubScreen({ github: gh, access, org: 'Otzaria', catalogRepos: [], kind: 'issues', searchParams: '', now: NOW }))
})

test('מטמון משותף של הלקוח בין צופים שונים אינו מדליף: כל צופה מקבל רק את מה שמורשה לו', async () => {
  const s1 = setup({ login: 'dev-a', permission: 'write' })
  const withAccess = await load(s1)
  // אותו fake (כלומר אותו מטמון נתוני GitHub), צופה אחר בלי הרשאה
  const stranger = createRepoAccess({ github: s1.gh, org: 'Otzaria', login: null })
  const without = await load({ gh: s1.gh, access: stranger })
  assert.ok(withAccess.items.some((i) => i.repo === 'secret-plan'))
  assert.ok(!JSON.stringify(without).includes('secret-plan'))
})

test('toSearchParams: ערך בודד, מערך (פרמטר חוזר) וקלט ריק', () => {
  const p = toSearchParams({ q: 'x', label: ['a', 'b'], flag: undefined })
  assert.equal(p.get('q'), 'x')
  assert.deepEqual(p.getAll('label'), ['a', 'b'])
  assert.equal(p.get('flag'), '')
  assert.equal(toSearchParams(undefined).toString(), '')
})
