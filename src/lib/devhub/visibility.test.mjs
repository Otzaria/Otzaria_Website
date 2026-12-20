/**
 * מה הצופה רשאי לראות (visibility.js) והמתאם לזהות GitHub (identity.js). הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRepoAccess, orgRepoIndex } from './visibility.js'
import { getViewerGithubIdentity, getViewerGithubId, GITHUB_IDENTITY_AVAILABLE } from './identity.js'
import { createFakeGithub, orgRepos } from './testing/fakeGithub.js'

const REPOS = orgRepos({ otzaria: false, 'Secret-Repo': true, other: true })
const permission = (p) => ({ status: 200, data: { permission: p } })

test('בלי חשבון מקושר: מאגרים ציבוריים בלבד, ובלי אף בדיקת הרשאה', async () => {
  const gh = createFakeGithub({ rest: { '/orgs/Otzaria/repos': REPOS } })
  const access = createRepoAccess({ github: gh, org: 'Otzaria', login: null })
  const items = [{ repo: 'otzaria' }, { repo: 'secret-repo' }, { repo: 'unknown' }]
  assert.deepEqual(await access.filter(items), [{ repo: 'otzaria' }])
  assert.ok(!gh.calls.some((c) => c.kind === 'status'))
})

test('חשבון מקושר: מאגר פרטי רק עם הרשאת קריאה ומעלה; none/404 — לא', async () => {
  const gh = createFakeGithub({
    rest: { '/orgs/Otzaria/repos': REPOS },
    status: {
      '/repos/Otzaria/Secret-Repo/collaborators/dev-a/permission': permission('read'),
      '/repos/Otzaria/other/collaborators/dev-a/permission': permission('none'),
    },
  })
  const access = createRepoAccess({ github: gh, org: 'Otzaria', login: 'dev-a' })
  assert.equal(await access.canSee('otzaria'), true)
  assert.equal(await access.canSee('secret-repo'), true)
  assert.equal(await access.canSee('other'), false)
  assert.equal(await access.canSee('not-in-org'), false)
  // ההחלטה נשמרת לבקשה: אין בדיקה כפולה
  await access.canSee('Secret-Repo')
  assert.equal(gh.calls.filter((c) => c.path?.includes('Secret-Repo')).length, 1)

  const noAccess = createRepoAccess({ github: createFakeGithub({ rest: { '/orgs/Otzaria/repos': REPOS } }), org: 'Otzaria', login: 'stranger' })
  assert.equal(await noAccess.canSee('secret-repo'), false, '404 מבדיקת ההרשאה = אין גישה')
})

test('login לא תקין נחשב כאין חשבון (לא נכנס לנתיב)', async () => {
  const gh = createFakeGithub({ rest: { '/orgs/Otzaria/repos': REPOS }, status: { '/repos/': permission('admin') } })
  const access = createRepoAccess({ github: gh, org: 'Otzaria', login: '../evil' })
  assert.equal(access.viewer, null)
  assert.equal(await access.canSee('secret-repo'), false)
  assert.ok(!gh.calls.some((c) => c.kind === 'status'))
})

test('orgRepoIndex: עמודי המשך עד שעמוד קצר מ-100', async () => {
  const page1 = Array.from({ length: 100 }, (_, i) => ({ name: `r${i}`, private: false }))
  const gh = createFakeGithub({ rest: { '/orgs/Otzaria/repos': (p) => (/[?&]page=1(&|$)/.test(p) ? page1 : [{ name: 'last', private: true }]) } })
  const idx = await orgRepoIndex(gh, 'Otzaria')
  assert.equal(idx.size, 101)
  assert.equal(idx.get('last').private, true)
})

test('identity: מחובר ל-githubLink; עם resolver מוזרק — רק login תקין, ו-getViewerGithubId רק id', async () => {
  assert.equal(GITHUB_IDENTITY_AVAILABLE, true)
  assert.equal(await getViewerGithubIdentity(null), null)
  assert.equal(await getViewerGithubIdentity({}), null)
  assert.equal(await getViewerGithubIdentity(null, { resolve: async () => ({ id: 1, login: 'a' }) }), null)
  assert.deepEqual(await getViewerGithubIdentity({ id: 'u1' }, { resolve: async () => ({ id: 7, login: 'dev-a' }) }), { id: 7, login: 'dev-a' })
  assert.equal(await getViewerGithubIdentity({ id: 'u1' }, { resolve: async () => ({ id: 7, login: null }) }), null)
  assert.equal(await getViewerGithubIdentity({ id: 'u1' }, { resolve: async () => ({ id: 7, login: 'a b' }) }), null)
})

test('identity: getViewerGithubId — id מספרי חוקי בלבד (גם בלי login)', async () => {
  assert.deepEqual(await getViewerGithubId({ id: 'u1' }, { resolve: async () => ({ id: 7, login: null }) }), { id: 7 })
  assert.equal(await getViewerGithubId({ id: 'u1' }, { resolve: async () => null }), null)
  assert.equal(await getViewerGithubId({ id: 'u1' }, { resolve: async () => ({ id: '7', login: 'a' }) }), null)
  assert.equal(await getViewerGithubId(null, { resolve: async () => ({ id: 7 }) }), null)
})
