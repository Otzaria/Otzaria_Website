/**
 * מדידת צד הלקוח (§44): buildScreenModel (בחירת מאגרים → מסננים → מיון → פאצטים) על אלפי פריטים, p50/p95 על 20+ הרצות לכל תרחיש.
 * מודד את הלוגיקה הטהורה בלבד (node, בלי דפדפן) — לא מודד רינדור/layout/paint בדפדפן אמיתי.
 * הרצה: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/devhub-client-bench.mjs [--items 8000] [--runs 30]
 */
import { performance } from 'node:perf_hooks'
import { buildScreenModel } from '../src/lib/devhub/hub/screenModel.js'
import { buildRepoDescriptors, normalizeScope } from '../src/lib/devhub/hub/repoScope.js'
import { normalizeFilters } from '../src/lib/devhub/hub/filters.js'
import { DEFAULT_SORT, normalizeSort } from '../src/lib/devhub/hub/sorting.js'
import { defaultPrefs } from '../src/lib/devhub/hub/views.js'
import { makeIssue } from '../src/lib/devhub/hub/testing/fixtures.js'

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? Number(process.argv[i + 1]) : d }
const N = arg('items', 8000)
const RUNS = arg('runs', 30)
const REPOS = 83
const LABELS = ['bug', 'enhancement', 'docs', 'good first issue', 'help wanted', 'question', 'ui', 'search', 'sync', 'perf']
const names = Array.from({ length: REPOS }, (_, i) => `repo-${i}`)
const orgIndex = new Map(names.map((n) => [n, { name: n, private: false, archived: false }]))
const descriptors = buildRepoDescriptors({ orgIndex, canSee: () => true, catalogRepos: [] })
let seed = 12345
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296 }
const pick = (a) => a[Math.floor(rnd() * a.length)]
const items = Array.from({ length: N }, (_, i) => makeIssue({
  repo: pick(names), number: i + 1, title: `באג מספר ${i} בחיפוש ${pick(['טקסט', 'ספרים', 'סנכרון', 'PDF'])}`,
  labels: [pick(LABELS), pick(LABELS)], assignees: rnd() < 0.3 ? [pick(['dev-a', 'dev-b', 'dev-c'])] : [],
  priority: pick(['P0', 'P1', 'P2', null]), milestone: rnd() < 0.3 ? { title: `v${1 + Math.floor(rnd() * 5)}.${Math.floor(rnd() * 9)}.0` } : null,
  updatedAt: new Date(Date.UTC(2026, 10, 1 + Math.floor(rnd() * 25))).toISOString(),
  state: rnd() < 0.75 ? 'open' : 'closed', source: pick(['human', 'automation', 'agent']),
}))
const state = (f = {}, extra = {}) => ({ scope: normalizeScope({}), filters: normalizeFilters(f), sort: [...DEFAULT_SORT], density: 'dense', ...extra })
const prefs = defaultPrefs()
const scenarios = {
  'ברירת מחדל (פתוחים, מיון ברירת מחדל)': state(),
  'חיפוש טקסט': state({ q: 'סנכרון' }),
  'תווית + עדיפות': state({ labels: ['bug'], priorities: ['P1'] }),
  'כולל סגורים, ללא מסנן': state({ state: 'all' }),
  'בחירת 10 מאגרים': state({}, { scope: normalizeScope({ mode: 'repos', repos: names.slice(0, 10) }) }),
  'מיון לפי עדכון': state({}, { sort: normalizeSort([{ key: 'updated', dir: 'desc' }]) }),
}
const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.max(0, Math.ceil((p / 100) * s.length) - 1)] }
console.log(`פריטים: ${N}, מאגרים: ${REPOS}, הרצות לתרחיש: ${RUNS} (אחרי 3 חימום)`)
for (const [name, st] of Object.entries(scenarios)) {
  for (let i = 0; i < 3; i += 1) buildScreenModel({ items, descriptors, state: st, prefs, viewerLogin: 'dev-a' })
  const ms = []
  let shown = 0
  for (let i = 0; i < RUNS; i += 1) {
    const t = performance.now()
    shown = buildScreenModel({ items, descriptors, state: st, prefs, viewerLogin: 'dev-a' }).counts.shown
    ms.push(performance.now() - t)
  }
  console.log(`${name.padEnd(40)} shown=${String(shown).padEnd(5)} p50=${pct(ms, 50).toFixed(1)}ms p95=${pct(ms, 95).toFixed(1)}ms max=${Math.max(...ms).toFixed(1)}ms`)
}
