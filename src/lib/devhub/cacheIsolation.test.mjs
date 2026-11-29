/**
 * המטמון המשותף לא מדליף נתוני מאגר פרטי בין צופים: לקוח אחד אמיתי (github.js, עם המטמון שלו) ו-fetch מדומה,
 * וצופים שונים ברצף על אותו מטמון — עם הרשאה, בלי חשבון מקושר, ועם חשבון בלי הרשאה. גם הסדר ההפוך נבדק
 * (צופה מורשה שחימם את המטמון לפני צופה לא מורשה), כי שם בדיוק דליפה הייתה מופיעה.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDevhubGithub, createTtlCache } from './github.js'
import { createRepoAccess } from './visibility.js'
import { fetchOpenTasks } from './githubQueries.js'

const issue = (repo, number) => ({
  number, title: `${repo} ${number}`, html_url: `https://github.com/Otzaria/${repo}/issues/${number}`,
  repository_url: `https://api.github.com/repos/Otzaria/${repo}`, user: { login: 'x' }, labels: [], assignees: [],
})

function server() {
  const calls = []
  const impl = async (url) => {
    calls.push(url)
    const u = new URL(url)
    let status = 200
    let body
    if (u.pathname === '/orgs/Otzaria/repos') body = [{ name: 'otzaria', private: false }, { name: 'Secret', private: true }]
    else if (u.pathname === '/search/issues') body = { total_count: 3, items: [issue('otzaria', 1), issue('Secret', 2), issue('Secret', 3)] }
    else if (u.pathname === '/repos/Otzaria/Secret/collaborators/insider/permission') body = { permission: 'write' }
    else if (u.pathname === '/repos/Otzaria/Secret/collaborators/outsider/permission') body = { permission: 'none' }
    else { status = 404; body = { message: 'Not Found' } }
    return { status, ok: status === 200, headers: { get: () => null }, text: async () => JSON.stringify(body) }
  }
  return { impl, calls }
}

const viewTasks = async (github, login) => {
  const access = createRepoAccess({ github, org: 'Otzaria', login })
  const { tasks } = await fetchOpenTasks({ github, access, org: 'Otzaria' })
  return tasks.map((t) => `${t.repo}#${t.number}`)
}

test('מטמון משותף: הצופה המורשה רואה את המאגר הפרטי; האחרים — 0 פריטים ממנו, באותו מטמון ובכל סדר', async () => {
  const { impl, calls } = server()
  const github = createDevhubGithub({ token: 't', fetchImpl: impl, cache: createTtlCache() })

  assert.deepEqual(await viewTasks(github, 'insider'), ['otzaria#1', 'Secret#2', 'Secret#3'])
  // המטמון כבר חם (כולל תוצאות החיפוש עם הפריטים הפרטיים) — ועדיין:
  assert.deepEqual(await viewTasks(github, null), ['otzaria#1'], 'בלי חשבון מקושר')
  assert.deepEqual(await viewTasks(github, 'outsider'), ['otzaria#1'], 'חשבון בלי הרשאה')
  assert.deepEqual(await viewTasks(github, 'stranger'), ['otzaria#1'], 'חשבון שאינו שותף (404)')
  assert.deepEqual(await viewTasks(github, 'insider'), ['otzaria#1', 'Secret#2', 'Secret#3'])

  // החיפוש עצמו יצא פעם אחת (מטמון לפי הבקשה), ובדיקת ההרשאה — אחת לכל login
  assert.equal(calls.filter((u) => u.includes('/search/issues')).length, 1)
  const perm = calls.filter((u) => u.includes('/collaborators/'))
  assert.deepEqual(perm.map((u) => new URL(u).pathname.split('/')[5]).sort(), ['insider', 'outsider', 'stranger'])
})

test('בדיקת ההרשאה נשמרת לפי login: הרשאה של צופה אחד לא משמשת צופה אחר', async () => {
  const { impl } = server()
  const github = createDevhubGithub({ token: 't', fetchImpl: impl, cache: createTtlCache() })
  const insider = createRepoAccess({ github, org: 'Otzaria', login: 'insider' })
  const outsider = createRepoAccess({ github, org: 'Otzaria', login: 'outsider' })
  assert.equal(await insider.canSee('Secret'), true)
  assert.equal(await outsider.canSee('Secret'), false)
  assert.equal(await createRepoAccess({ github, org: 'Otzaria', login: null }).canSee('secret'), false)
})
