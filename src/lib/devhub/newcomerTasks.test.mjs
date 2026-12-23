/**
 * משימות למתחילים (newcomerTasks.js) ושלמות קובץ הנתונים. הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isStillAvailable, loadNewcomerTasks, taskContact, MAINTAINER_FALLBACK } from './newcomerTasks.js'
import { maintainersByRepo } from './catalog.js'
import { createFakeGithub, orgRepos } from './testing/fakeGithub.js'

const data = JSON.parse(readFileSync(new URL('../../data/developers/newcomer-tasks.json', import.meta.url), 'utf8'))
const catalog = JSON.parse(readFileSync(new URL('../../data/developers/catalog.json', import.meta.url), 'utf8'))

test('קובץ הנתונים: לכל משימה כל השדות של §13, ומאגר העבודה עם הוראות הכנה', () => {
  assert.ok(data.tasks.length >= 5)
  const keys = new Set()
  for (const t of data.tasks) {
    const id = `${t.repo}#${t.number}`
    assert.ok(!keys.has(id), `כפול: ${id}`)
    keys.add(id)
    for (const f of ['title', 'summary', 'background', 'area']) assert.ok(String(t[f] || '').trim(), `${id}: ${f}`)
    for (const f of ['files', 'tests', 'acceptance']) assert.ok(Array.isArray(t[f]) && t[f].length, `${id}: ${f}`)
    assert.ok(data.setup[t.workRepo || t.repo]?.steps?.length, `${id}: הכנת סביבה`)
  }
  // המשימות שהוצאו לא חזרו לרשימה
  for (const x of data._meta.excluded) assert.ok(!keys.has(`${x.repo}#${x.number}`))
})

test('הוראות ההכנה לא מקודדות מספר גרסת Flutter (נסחף מול pubspec.yaml של התוכנה)', () => {
  const text = data.setup.otzaria.steps.join('\n')
  assert.match(text, /pubspec\.yaml/)
  assert.doesNotMatch(text, /\b\d+\.\d+\.\d+\b/, 'גרסה קשיחה בהוראות ההכנה: להפנות ל-pubspec.yaml')
})

test('איש קשר: רק שמות מטבלת המתחזקים בקטלוג (משוער); בלעדיה — "מתחזק המאגר"', () => {
  const m = maintainersByRepo(catalog.repos)
  const known = new Set(catalog.repos.flatMap((r) => r.maintainersUnconfirmed || []))
  for (const t of data.tasks) {
    const c = taskContact(t.workRepo || t.repo, m)
    if (c.logins.length) {
      assert.equal(c.inferred, true)
      for (const l of c.logins) assert.ok(known.has(l), `שם שלא מהטבלה: ${l}`)
    } else assert.equal(c.label, MAINTAINER_FALLBACK)
  }
  assert.deepEqual(taskContact('no-such-repo', m), { logins: [], inferred: false, label: MAINTAINER_FALLBACK })
})

test('isStillAvailable: פתוח, בלי assignee, ואינו PR', () => {
  assert.equal(isStillAvailable({ state: 'open', assignees: [] }), true)
  assert.equal(isStillAvailable({ state: 'closed', assignees: [] }), false)
  assert.equal(isStillAvailable({ state: 'open', assignees: [{ login: 'a' }] }), false)
  assert.equal(isStillAvailable({ state: 'open', assignees: [], pull_request: {} }), false)
  assert.equal(isStillAvailable(null), false)
})

const sample = {
  _meta: { verifiedAt: '2026-11-29' },
  setup: { otzaria: { steps: ['x'] }, 'otzaria-library': { steps: ['y'] } },
  tasks: [
    { repo: 'otzaria', number: 1, title: 'פנוי' },
    { repo: 'otzaria', number: 2, title: 'שויך' },
    { repo: 'otzaria', number: 3, title: 'נסגר' },
    { repo: 'otzaria', number: 4, title: 'נכשל' },
    { repo: 'otzaria', number: 5, title: 'בספרייה', workRepo: 'otzaria-library' },
    { repo: 'Secret', number: 6, title: 'פרטי' },
  ],
}

test('loadNewcomerTasks עם GitHub: רק משימות שעדיין פנויות ובמאגר שהצופה רואה; כישלון — לא מוצג', async () => {
  const gh = createFakeGithub({
    rest: {
      '/orgs/Otzaria/repos': orgRepos({ otzaria: false, Secret: true }),
      '/repos/Otzaria/otzaria/issues/1': { state: 'open', assignees: [], html_url: 'u1', labels: [{ name: 'bug' }], updated_at: 'd' },
      '/repos/Otzaria/otzaria/issues/2': { state: 'open', assignees: [{ login: 'a' }] },
      '/repos/Otzaria/otzaria/issues/3': { state: 'closed', assignees: [] },
      '/repos/Otzaria/otzaria/issues/4': new Error('502'),
      '/repos/Otzaria/otzaria/issues/5': { state: 'open', assignees: [] },
      '/repos/Otzaria/Secret/issues/6': { state: 'open', assignees: [] },
    },
  })
  const { createRepoAccess } = await import('./visibility.js')
  const access = createRepoAccess({ github: gh, org: 'Otzaria', login: null })
  const res = await loadNewcomerTasks({ data: sample, maintainersByRepo: { otzaria: ['Y-PLONI'] }, github: gh, access })
  assert.equal(res.live, true)
  assert.deepEqual(res.rows.map((r) => r.number), [1, 5])
  assert.equal(res.hidden, 4)
  assert.equal(res.rows[0].url, 'u1')
  assert.deepEqual(res.rows[0].labels, ['bug'])
  assert.deepEqual(res.rows[0].contact, { logins: ['Y-PLONI'], inferred: true })
  assert.deepEqual(res.rows[1].setup, { steps: ['y'] }, 'הכנת הסביבה לפי מאגר העבודה')
  assert.deepEqual(res.rows[1].contact.label, MAINTAINER_FALLBACK)
  assert.ok(!gh.calls.some((c) => c.path?.includes('/Secret/issues')), 'מאגר פרטי בלי הרשאה — בלי פנייה')
})

test('loadNewcomerTasks בלי GitHub: הצילום, מסומן live:false ובתאריך', async () => {
  const res = await loadNewcomerTasks({ data: sample })
  assert.equal(res.live, false)
  assert.equal(res.verifiedAt, '2026-11-29')
  assert.equal(res.rows.length, 6)
  assert.equal(res.rows[0].url, 'https://github.com/Otzaria/otzaria/issues/1')
})
