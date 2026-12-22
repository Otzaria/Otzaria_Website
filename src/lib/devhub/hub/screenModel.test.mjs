/**
 * צינור המסך בצד הלקוח (screenModel.js): בחירת מאגרים → מסננים → מיון, עם אותו מודל ל-issues ול-PR. הרצה:
 * node --test src/lib/devhub/hub/screenModel.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildScreenModel } from './screenModel.js'
import { buildRepoDescriptors, normalizeScope } from './repoScope.js'
import { normalizeFilters } from './filters.js'
import { DEFAULT_SORT } from './sorting.js'
import { defaultPrefs } from './views.js'
import { deriveItemVersion } from './versions.js'
import { makeIssue, makePr } from './testing/fixtures.js'

const ORG = new Map(['otzaria', 'otzaria-library', 'Otzaria_Website'].map((n) => [n.toLowerCase(), { name: n, private: false, archived: false }]))
const descriptors = buildRepoDescriptors({ orgIndex: ORG, canSee: () => true, catalogRepos: [{ repo: 'otzaria', area: 'ליבת התוכנה', kind: 'פעיל', maintainersUnconfirmed: ['dev-a'] }] })
const state = (over = {}) => ({ scope: normalizeScope({}), filters: normalizeFilters({}), sort: [...DEFAULT_SORT], density: 'dense', ...over })
const model = (items, s = state(), extra = {}) => buildScreenModel({ items, descriptors, state: s, prefs: defaultPrefs(), viewerLogin: null, ...extra })

const ISSUES = [
  makeIssue({ number: 1, repo: 'otzaria', labels: ['bug'] }),
  makeIssue({ number: 2, repo: 'otzaria-library', labels: ['bug'] }),
  makeIssue({ number: 3, repo: 'Otzaria_Website', labels: ['docs'] }),
]

test('כל המאגרים: כל הפריטים; ספירות מתיישבות', () => {
  const m = model(ISSUES)
  assert.equal(m.counts.total, 3)
  assert.equal(m.counts.shown, 3)
  assert.deepEqual(m.scopeRepos, ['Otzaria_Website', 'otzaria', 'otzaria-library'])
})

test('בחירת מאגר מצמצמת, וגם הסיכומים (פאצטים) נספרים רק בתוך הבחירה', () => {
  const m = model(ISSUES, state({ scope: normalizeScope({ mode: 'repos', repos: ['otzaria'] }) }))
  assert.deepEqual(m.rows.map((r) => r.key), ['otzaria#1'])
  assert.deepEqual(m.facets.labels, [{ value: 'bug', count: 1 }])
})

test('אותו מסנן מאגרים חל על issues ועל PR', () => {
  const prs = [makePr({ number: 10, repo: 'otzaria' }), makePr({ number: 11, repo: 'otzaria-library' })]
  const s = state({ scope: normalizeScope({ mode: 'repos', repos: ['otzaria-library'] }) })
  assert.deepEqual(model(ISSUES, s).rows.map((r) => r.repo), ['otzaria-library'])
  assert.deepEqual(model(prs, s).rows.map((r) => r.repo), ['otzaria-library'])
})

test('פריט ממאגר שאינו במתארים (כלומר לא נראה לצופה) לעולם אינו מוצג — הגנה בעומק', () => {
  const m = model([...ISSUES, makeIssue({ number: 9, repo: 'secret-plan' })])
  assert.equal(m.counts.total, 3)
  assert.ok(!m.rows.some((r) => r.repo === 'secret-plan'))
  assert.ok(!JSON.stringify(m.facets).includes('secret-plan'))
})

test('מסננים ומיון מוחלים אחרי הבחירה; "שלי" ו"@me" לפי הצופה', () => {
  const items = [makeIssue({ number: 1, assignees: ['dev-a'], priority: 'Low' }), makeIssue({ number: 2, assignees: ['dev-a'], priority: 'High' }), makeIssue({ number: 3, assignees: ['dev-b'] })]
  const s = state({ filters: normalizeFilters({ assignees: ['@me'] }), sort: [{ key: 'priority', dir: 'asc' }] })
  assert.deepEqual(model(items, s, { viewerLogin: 'dev-a' }).rows.map((r) => r.number), [2, 1])
  assert.deepEqual(model(items, s, { viewerLogin: null }).rows, [])
  const mine = state({ scope: normalizeScope({ mode: 'mine' }) })
  assert.deepEqual(model(ISSUES, mine, { viewerLogin: 'DEV-A' }).rows.map((r) => r.repo), ['otzaria'])
})

test('סדר גרסאות יחסי יציב כשהבחירה משתנה (הדירוג מחושב על כל הפריטים שנטענו)', () => {
  const ms = (t) => ({ milestone: { title: t, dueOn: null, number: 1 }, version: deriveItemVersion({ title: t }) })
  const items = [makeIssue({ number: 1, ...ms('1.10') }), makeIssue({ number: 2, ...ms('1.9') }), makeIssue({ number: 3, ...ms('1.11') })]
  const s = state({ filters: normalizeFilters({ versions: ['1.10', '1.11'] }), sort: [{ key: 'targetVersion', dir: 'asc' }] })
  assert.deepEqual(model(items, s).rows.map((r) => r.number), [1, 3])
})
