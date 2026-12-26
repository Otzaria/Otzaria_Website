/**
 * הזהות ב-GitHub לפי המזהה היציב (githubId), לא לפי ה-login ששמור באתר (§10): אם המשתמש שינה username ב-GitHub, ה-login השמור
 * מיושן — ובמיוחד: GitHub משחרר username ישן ואדם אחר יכול לתפוס אותו, ואז בדיקת ההרשאה למאגר פרטי לפי ה-login הישן הייתה
 * מעניקה לו את ההרשאות של אדם אחר. המתאם מאמת את ה-login מול GET /user/{id} (מזהה יציב).
 * הרצה: node --test src/lib/devhub/identity.stable.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getViewerGithubIdentity } from './identity.js'
import { createRepoAccess } from './visibility.js'
import { createFakeGithub } from './testing/fakeGithub.js'

const stored = { id: 7, login: 'old-name' }
const resolve = async () => stored

test('שינוי username ב-GitHub: ה-login נלקח מהמזהה היציב, לא מהשמור באתר', async () => {
  const gh = createFakeGithub({ status: { '/user/7': { status: 200, data: { id: 7, login: 'new-name' } } } })
  const identity = await getViewerGithubIdentity({ id: 'u1' }, { resolve, github: gh })
  assert.deepEqual(identity, { id: 7, login: 'new-name' }, 'לפני התיקון: old-name')
})

test('username ישן שנתפס בידי אדם אחר: לא נשלחת בדיקת הרשאה על ה-login הישן, והצופה לא רואה את המאגר הפרטי של האדם האחר', async () => {
  // בבעלות "old-name" היום אדם אחר, שיש לו כתיבה במאגר הפרטי; המשתמש שלנו (id 7) הוא היום "new-name" ואין לו הרשאה
  const gh = createFakeGithub({
    rest: { '/orgs/Otzaria/repos': [{ name: 'Secret', private: true, archived: false }] },
    status: {
      '/user/7': { status: 200, data: { id: 7, login: 'new-name' } },
      '/repos/Otzaria/Secret/collaborators/old-name/permission': { status: 200, data: { permission: 'write' } },
      '/repos/Otzaria/Secret/collaborators/new-name/permission': { status: 404, data: null },
    },
  })
  const identity = await getViewerGithubIdentity({ id: 'u1' }, { resolve, github: gh })
  const access = createRepoAccess({ github: gh, org: 'Otzaria', login: identity?.login ?? null })
  assert.equal(await access.canSee('Secret'), false)
  assert.ok(!gh.calls.some((c) => String(c.path).includes('/collaborators/old-name/')))
})

test('המזהה לא תואם / החשבון נמחק / GitHub לא זמין: אין זהות (נכשל סגור), בלי חשיפת מאגרים פרטיים', async () => {
  const mismatch = createFakeGithub({ status: { '/user/7': { status: 200, data: { id: 8, login: 'someone' } } } })
  assert.equal(await getViewerGithubIdentity({ id: 'u1' }, { resolve, github: mismatch }), null)
  const gone = createFakeGithub({ status: { '/user/7': { status: 404, data: null } } })
  assert.equal(await getViewerGithubIdentity({ id: 'u1' }, { resolve, github: gone }), null)
  const down = { restStatus: async () => { throw new Error('GitHub down') } }
  assert.equal(await getViewerGithubIdentity({ id: 'u1' }, { resolve, github: down }), null)
  const badLogin = createFakeGithub({ status: { '/user/7': { status: 200, data: { id: 7, login: 'a b;rm' } } } })
  assert.equal(await getViewerGithubIdentity({ id: 'u1' }, { resolve, github: badLogin }), null)
})

test('בלי לקוח GitHub (למשל בדיקות / לא מוגדר) — ההתנהגות הקודמת: ה-login השמור; בלי משתמש מקושר — null בלי בקשה', async () => {
  assert.deepEqual(await getViewerGithubIdentity({ id: 'u1' }, { resolve }), stored)
  const gh = createFakeGithub()
  assert.equal(await getViewerGithubIdentity({ id: 'u2' }, { resolve: async () => null, github: gh }), null)
  assert.equal(gh.calls.length, 0, 'משתמש בלי קישור אינו גורם לבקשה ל-GitHub')
})
