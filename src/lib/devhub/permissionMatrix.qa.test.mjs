/**
 * מטריצת ההרשאות של מרכז העבודה, מקצה לקצה על ה-handlers והלקוח האמיתיים (GitHub מדומה ברמת ה-fetch, בלי רשת):
 *   ארבעה סוגי משתמשים — בלי קישור GitHub / מתנדב / מתחזק של מאגרים מסוימים / מנהל — ולכל אחד: אילו מאגרים ופריטים מוצגים,
 *   מה מוסתר, אילו פעולות מותרות ונחסמות; ומה קורה כשההרשאה משתנה, כשהמשתמש מתחלף, כשה-username משתנה וכשהמטמון ישן.
 * שמות המאגרים והמשתמשים בדויים. הרצה: node --test src/lib/devhub/permissionMatrix.qa.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDevhubGithub, createTtlCache, DEVHUB_CACHE_TTL_MS } from './github.js'
import { getViewerGithubId, getViewerGithubIdentity } from './identity.js'
import { createRepoAccess, PERMISSION_TTL_MS } from './visibility.js'
import { buildMockOrg, createMockGithubFetch } from './testing/mockOrg.js'
import { loadHubScreen, loadHubMore } from './hub/loader.js'
import { handleHubItem } from './hub/itemRoute.js'
import { handleHubMore } from './hub/moreRoute.js'
import { applyFilters, filterFacets } from './hub/filters.js'
import { resolveScope, scopeFacets, searchRepos } from './hub/repoScope.js'
import { handleAutomationRequest } from './automation/handler.js'
import { handleRulesRequest } from './automation/rulesApi.js'
import { createMemoryStore } from './automation/store.js'
import { handleTransferOperation } from './transfer/handler.js'
import { createTransferGithub } from './transfer/github.js'
import { createActionsGithub } from '../devhubActions/github.js'
import { handleDevhubAction } from '../devhubActions/handler.js'

const PUBLIC = ['public-a', 'public-b']
const PRIVATE = ['hidden-x', 'hidden-y']
const NAMES = [...PUBLIC, ...PRIVATE]
const quiet = { info() {}, warn() {} }
const ENV = {
  NEXTAUTH_URL: 'https://otzaria.org', DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_ACTIONS_ENABLED: '1', DEVELOPER_HUB_ACTION_SET_LABELS: '1',
  DEVELOPER_HUB_AUTOMATION_ENABLED: '1', DEVELOPER_HUB_AUTOMATION_TAKE: '1', DEVELOPER_HUB_AUTOMATION_RULES: '1', DEVELOPER_HUB_TRANSFER_ENABLED: '1', DEVELOPER_HUB_TRANSFER_CLONE: '1',
}
const post = (path) => new Request(`https://otzaria.org${path}`, { method: 'POST', headers: { origin: 'https://otzaria.org', 'sec-fetch-site': 'same-origin' } })

// משתמשי האתר: תפקיד באתר + המזהה המספרי המקושר ב-GitHub (וה-login ששמור באתר, שיכול להתיישן)
const USERS = {
  unlinked: { role: 'user', githubId: null },
  volunteer: { role: 'user', githubId: 10, githubLogin: 'vol' },
  maintainer: { role: 'developer', githubId: 20, githubLogin: 'maint' },
  owner: { role: 'admin', githubId: 30, githubLogin: 'boss' },
}

/** עולם אחד: לקוח קריאה משותף עם מטמון (כמו בשרת), שעון נשלט, והרשאות שאפשר לשנות באמצע */
function world() {
  const org = buildMockOrg({ catalogRepos: NAMES.map((repo) => ({ repo })), totalRepos: NAMES.length, privateRepos: 0, archivedRepos: 0, openIssues: 24, closedIssues: 0, openPrs: 12, mergedPrs: 0 })
  for (const r of org.repos) r.private = PRIVATE.includes(r.name)
  const clock = { t: 1_000_000 }
  // login → מאגר → הרשאה; במאגר ציבורי כל חשבון קורא
  const perms = { maint: { 'public-a': 'maintain', 'hidden-x': 'maintain' }, boss: Object.fromEntries(NAMES.map((n) => [n, 'admin'])) }
  const logins = { 10: 'vol', 20: 'maint', 30: 'boss' }
  const urls = []
  const lists = createMockGithubFetch(org, { baseMs: 0, perNodeMs: 0, restMs: 0 })
  const fetchImpl = async (url, init = {}) => {
    urls.push(String(url))
    const path = new URL(url).pathname
    const perm = /^\/repos\/Otzaria\/([^/]+)\/collaborators\/([^/]+)\/permission$/.exec(path)
    if (perm) {
      const [, repo, login] = perm
      if (!NAMES.includes(repo)) return Response.json({ message: 'Not Found' }, { status: 404 })
      const level = perms[login]?.[repo] ?? (PUBLIC.includes(repo) ? 'read' : 'none')
      return Response.json({ permission: level, role_name: level })
    }
    const user = /^\/user\/(\d+)$/.exec(path)
    if (user) return logins[user[1]] ? Response.json({ id: Number(user[1]), login: logins[user[1]] }) : Response.json({ message: 'Not Found' }, { status: 404 })
    if (path === '/graphql') {
      const { query, variables } = JSON.parse(init.body)
      if (/issue\(number:\$number\)/.test(query)) {
        const repo = org.byName.get(variables.name)
        if (!repo) return Response.json({ data: { repository: null } })
        const base = { id: `I_${repo.name}`, number: variables.number, title: `פריט ב-${repo.name}`, url: 'u', state: 'OPEN', createdAt: 'x', updatedAt: 'x', repository: { name: repo.name, owner: { login: 'Otzaria' } } }
        return Response.json({ data: { repository: { visibility: repo.private ? 'PRIVATE' : 'PUBLIC', issue: { ...base, comments: { totalCount: 0, nodes: [] }, labels: { nodes: [] }, assignees: { nodes: [] } } } } })
      }
      if (/hasIssuesEnabled/.test(query)) return Response.json({ data: { repository: org.byName.has(variables.name) ? { id: 'R', hasIssuesEnabled: true, visibility: 'PUBLIC' } : null } })
    }
    return lists.fetchImpl(url, init)
  }
  const github = createDevhubGithub({ token: 'read', fetchImpl, cache: createTtlCache({ now: () => clock.t }), now: () => clock.t, sleep: async () => {} })
  const users = structuredClone(USERS)
  const linked = async (sessionUser) => { const u = users[sessionUser?.id]; return u?.githubId ? { id: u.githubId, login: u.githubLogin } : null }
  const context = async (who) => {
    const identity = await getViewerGithubIdentity(who && { id: who }, { resolve: linked, github })
    return { configured: true, session: who ? { user: { id: who } } : null, config: { org: 'Otzaria' }, github, identity, access: createRepoAccess({ github, org: 'Otzaria', login: identity?.login ?? null }) }
  }
  const screen = async (who, kind = 'issues') => {
    const c = await context(who)
    return loadHubScreen({ github, access: c.access, org: 'Otzaria', catalogRepos: [], kind, searchParams: '' })
  }
  const store = createMemoryStore()
  const forbiddenWrite = async () => assert.fail('כתיבה ל-GitHub')
  const actionsGithub = createActionsGithub({ readToken: 'read', fetchImpl })
  const deps = (who) => ({
    env: ENV, logger: quiet, store, getSession: async () => (who ? { user: { id: who } } : null), loadUser: async (u) => users[u.id] && { role: users[u.id].role },
    getIdentity: (u) => getViewerGithubIdentity(u, { resolve: linked, github }),
  })
  return {
    clock, perms, logins, users, urls, byName: org.byName, screen, context, github,
    item: (who, repo) => handleHubItem({ searchParams: new URLSearchParams({ kind: 'issue', repo, number: '1' }) }, { enabled: () => true, getContext: () => context(who) }),
    more: (who, repo) => handleHubMore({ originOk: true, body: { kind: 'issues', state: 'open', continuation: [{ repo, cursor: 'c1', pages: 1 }] } }, { enabled: () => true, getContext: () => context(who), loadMore: loadHubMore }),
    label: (who, repo) => handleDevhubAction({ request: post('/api/developers/actions'), body: { action: 'set-labels', repo, number: 1, add: ['bug'], remove: [], expected: [], dryRun: true } }, { ...deps(who), getIdentity: (u) => getViewerGithubId(u, { resolve: linked }), github: { ...actionsGithub, execute: forbiddenWrite } }),
    take: (who, repo) => handleAutomationRequest({ request: post('/api/developers/automation'), body: { op: 'take', repo, number: 1, clientKey: 'client-key-1' } }, {
      ...deps(who), github: actionsGithub, runAction: async () => ({ status: 200, body: { ok: true, result: 'dry-run', plan: [] } }),
      canSeeRepo: (name, identity) => createRepoAccess({ github, org: 'Otzaria', login: identity.login }).canSee(name),
    }),
    clone: (who, repo, targetRepo) => handleTransferOperation({ request: post('/api/developers/transfer'), body: { op: 'clone-preview', repo, number: 1, targetRepo } }, { ...deps(who), github: createTransferGithub({ readToken: 'read', fetchImpl }) }),
    rule: (who, repos) => handleRulesRequest({ request: post('/api/developers/automation/rules'), body: { op: 'save', rule: { id: 'rule-a', name: 'r', description: 'כלל לבדיקה', priority: 5, conditions: { repos }, actions: [{ type: 'addLabel', label: 'x' }] } } }, { ...deps(who), github: actionsGithub, queues: {}, loadItems: async () => [] }),
  }
}
const repoNames = (data) => [...new Set(data.items.map((i) => i.repo))].sort()
const VISIBLE = { unlinked: PUBLIC, volunteer: PUBLIC, maintainer: ['hidden-x', ...PUBLIC], owner: [...PRIVATE, ...PUBLIC] }

for (const who of Object.keys(USERS)) {
  test(`${who}: רק המאגרים והפריטים המותרים — בבורר, ברשימות, בספירות, בחיפוש, בהשלמה ובסינון; ושום אזכור של המוסתרים`, async () => {
    const w = world()
    await w.screen('owner') // המטמון המשותף כבר חם בנתונים של מי שרואה הכול
    await w.screen('owner', 'prs')
    const hidden = NAMES.filter((n) => !VISIBLE[who].includes(n))
    for (const kind of ['issues', 'prs']) {
      const data = await w.screen(who, kind)
      assert.deepEqual(data.descriptors.map((d) => d.repo).sort(), [...VISIBLE[who]].sort())
      assert.deepEqual(repoNames(data), [...VISIBLE[who]].sort())
      const wire = JSON.stringify(data)
      for (const h of hidden) assert.ok(!wire.includes(h), `${h} נמצא בתשובה של ${who}`)
      // ספירות והצעות נגזרות רק מהנראים
      assert.equal(scopeFacets(data.descriptors).total, VISIBLE[who].length)
      assert.equal(resolveScope({ mode: 'all' }, { descriptors: data.descriptors }).count, VISIBLE[who].length)
      assert.ok(!hidden.some((h) => JSON.stringify(filterFacets(data.items)).includes(h)))
      for (const h of hidden) {
        assert.deepEqual(searchRepos(data.descriptors, h), [], 'השלמה בבורר')
        assert.deepEqual(applyFilters(data.items, { ...data.initialState.filters, q: h }), [], 'חיפוש טקסט')
        assert.deepEqual(resolveScope({ mode: 'repos', repos: [h] }, { descriptors: data.descriptors }), resolveScope({ mode: 'repos', repos: ['no-such-repo'] }, { descriptors: data.descriptors }), 'בחירה מהכתובת')
      }
    }
  })

  test(`${who}: קישור ישיר לפריט ובקשת API להמשך טעינה — מוסתר זהה למאגר שלא קיים`, async () => {
    const w = world()
    const anonymize = (r) => JSON.parse(JSON.stringify(r).replaceAll(/hidden-[xy]|no-such-repo/g, 'R').replaceAll(/"fetchedAt":"[^"]*"/g, '"fetchedAt":0'))
    for (const repo of NAMES) {
      const item = await w.item(who, repo)
      if (VISIBLE[who].includes(repo)) { assert.equal(item.status, 200); continue }
      assert.deepEqual(item, await w.item(who, 'no-such-repo'))
      assert.deepEqual(anonymize(await w.more(who, repo)), anonymize(await w.more(who, 'no-such-repo')))
    }
  })
}

test('אורח בלי session: 401 בכל הנתיבים, בלי שום פנייה ל-GitHub על מאגר', async () => {
  const w = world()
  const statuses = [await w.item(null, 'hidden-x'), await w.more(null, 'hidden-x'), await w.label(null, 'hidden-x'), await w.take(null, 'hidden-x'), await w.clone(null, 'hidden-x', 'public-a'), await w.rule(null, ['hidden-x'])].map((r) => r.status)
  assert.deepEqual(statuses, [401, 401, 401, 401, 401, 401])
  assert.ok(!w.urls.some((u) => u.includes('hidden-x')))
})

test('פעולות: מה מותר ומה נחסם לכל סוג משתמש', async () => {
  const w = world()
  const table = {}
  for (const who of Object.keys(USERS)) {
    const r = { labelPublic: await w.label(who, 'public-a'), labelHidden: await w.label(who, 'hidden-x'), takePublic: await w.take(who, 'public-a'), takeHidden: await w.take(who, 'hidden-x'), clone: await w.clone(who, 'public-a', 'hidden-x'), rule: await w.rule(who, ['public-b']) }
    table[who] = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, `${v.status} ${v.body.error ?? v.body.outcome ?? v.body.result}`]))
  }
  assert.deepEqual(table, {
    unlinked: { labelPublic: '403 forbidden_role', labelHidden: '403 forbidden_role', takePublic: '403 github_not_linked', takeHidden: '403 github_not_linked', clone: '403 forbidden_role', rule: '403 forbidden_role' },
    volunteer: { labelPublic: '403 forbidden_role', labelHidden: '403 forbidden_role', takePublic: '200 would_request', takeHidden: '403 forbidden', clone: '403 forbidden_role', rule: '403 forbidden_role' },
    maintainer: { labelPublic: '200 dry-run', labelHidden: '200 dry-run', takePublic: '200 would_take', takeHidden: '200 would_take', clone: '200 preview', rule: '403 forbidden' },
    owner: { labelPublic: '200 dry-run', labelHidden: '200 dry-run', takePublic: '200 would_take', takeHidden: '200 would_take', clone: '200 preview', rule: '200 created' },
  })
  // תפקיד באתר בלי הרשאה ב-GitHub: מאגר פרטי ומאגר שלא קיים — אותה דחייה
  const strip = (r, name) => JSON.parse(JSON.stringify([r.status, r.body]).replaceAll(name, 'R'))
  assert.deepEqual(strip(await w.label('maintainer', 'hidden-y'), 'hidden-y'), strip(await w.label('maintainer', 'no-such-repo'), 'no-such-repo'))
  assert.deepEqual(strip(await w.clone('maintainer', 'hidden-y', 'public-a'), 'hidden-y'), strip(await w.clone('maintainer', 'no-such-repo', 'public-a'), 'no-such-repo'))
})

test('שינוי הרשאה: שלילה חוסמת פעולה מיד, והתצוגה נסגרת תוך חלון ההרשאה גם כשנתוני הפריטים עוד במטמון; הענקה נפתחת באותו אופן', async () => {
  const w = world()
  assert.deepEqual(repoNames(await w.screen('maintainer')), VISIBLE.maintainer)
  delete w.perms.maint['hidden-x']
  assert.equal((await w.label('maintainer', 'hidden-x')).status, 403, 'פעולה בודקת הרשאה טרייה, בלי מטמון')
  w.clock.t += PERMISSION_TTL_MS + 1 // קצר מ-60 השניות של מטמון הפריטים
  const listCalls = w.urls.filter((u) => u.endsWith('/graphql')).length
  assert.deepEqual(repoNames(await w.screen('maintainer')), PUBLIC)
  assert.ok(w.urls.filter((u) => u.endsWith('/graphql')).length - listCalls <= 2, 'הפריטים הציבוריים הגיעו מהמטמון או בשאילתה אחת חדשה')
  assert.equal((await w.item('maintainer', 'hidden-x')).status, 404)
  assert.equal((await w.take('maintainer', 'hidden-x')).status, 403)
  w.perms.maint['hidden-y'] = 'read'
  w.clock.t += PERMISSION_TTL_MS + 1
  assert.deepEqual(repoNames(await w.screen('maintainer')), ['hidden-y', ...PUBLIC])
})

test('מאגר ציבורי שהפך לפרטי: נעלם ממי שאין לו הרשאה כשרשימת המאגרים שבמטמון פגה (עד דקה), גם אם הפריטים שלו עוד במטמון', async () => {
  const w = world()
  assert.deepEqual(repoNames(await w.screen('volunteer')), PUBLIC)
  w.byName.get('public-b').private = true
  w.perms.vol = { 'public-b': 'none' }
  w.clock.t += DEVHUB_CACHE_TTL_MS + 1
  const data = await w.screen('volunteer')
  assert.deepEqual(repoNames(data), ['public-a'])
  assert.ok(!JSON.stringify(data).includes('public-b'))
  assert.deepEqual(repoNames(await w.screen('maintainer')), ['hidden-x', 'public-a', 'public-b'], 'לחשבון הזה יש קריאה')
})

test('החלפת משתמש ברצף על אותו שרת ואותו מטמון: כל אחד רואה רק את שלו, בכל סדר', async () => {
  const w = world()
  for (const who of ['owner', 'unlinked', 'maintainer', 'volunteer', 'owner', 'volunteer']) assert.deepEqual(repoNames(await w.screen(who)), [...VISIBLE[who]].sort(), who)
})

test('אותו משתמש באתר שקישר חשבון GitHub אחר, או ניתק: ההרשאות עוברות מיד לחשבון הנוכחי', async () => {
  const w = world()
  assert.deepEqual(repoNames(await w.screen('maintainer')), VISIBLE.maintainer)
  Object.assign(w.users.maintainer, { githubId: 10, githubLogin: 'vol' })
  assert.deepEqual(repoNames(await w.screen('maintainer')), PUBLIC)
  assert.equal((await w.label('maintainer', 'hidden-x')).status, 403)
  w.users.maintainer.githubId = null
  assert.deepEqual(repoNames(await w.screen('maintainer')), PUBLIC)
  assert.equal((await w.label('maintainer', 'public-a')).body.error, 'github_not_linked')
})

test('שינוי username: המזהה היציב קובע. אדם אחר שתפס את השם הישן אינו מקנה למשתמש שלנו את הרשאותיו, והמשתמש שומר על שלו', async () => {
  const w = world()
  w.logins[20] = 'maint-new' // המתחזק שינה שם; באתר שמור עדיין maint
  w.perms['maint-new'] = w.perms.maint
  w.perms.maint = { 'hidden-y': 'admin' } // השם הישן שייך עכשיו למישהו אחר, עם גישה למאגר אחר
  assert.deepEqual(repoNames(await w.screen('maintainer')), VISIBLE.maintainer)
  assert.equal((await w.label('maintainer', 'hidden-x')).status, 200)
  assert.equal((await w.label('maintainer', 'hidden-y')).status, 403)
  assert.ok(!w.urls.some((u) => u.includes('/collaborators/maint/')), 'השם הישן לא נבדק בכלל')
})

test('הורדת תפקיד באתר ומחיקת משתמש חלות מיד על פעולות (התפקיד מה-DB ולא מה-session)', async () => {
  const w = world()
  w.users.maintainer.role = 'user'
  for (const r of [await w.label('maintainer', 'public-a'), await w.clone('maintainer', 'public-a', 'public-b'), await w.rule('maintainer', ['public-a'])]) assert.deepEqual([r.status, r.body.error], [403, 'forbidden_role'])
  delete w.users.maintainer
  assert.equal((await w.label('maintainer', 'public-a')).status, 401)
})
