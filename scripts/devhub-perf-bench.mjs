// מדידת טעינה קרה של "כל האיסויים" / "כל ה-PR" מול GitHub מדומה (src/lib/devhub/testing/mockOrg.js) — אין רשת ואין טוקן אמיתי.
// הרצה: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/devhub-perf-bench.mjs [--runs 20] [--kind issues|prs]
//        [--scenario default|heavy] [--label before] [--base 120] [--per-node 0.25] [--out file.json]
// כל ריצה = תהליך קר (לקוח GitHub חדש עם מטמון ריק). מודד: זמן עד התוכן הראשוני (תשובת loadHubScreen) וזמן עד שהרשימה שלמה
// (אחרי כל ההמשכים, כמו שהלקוח מבצע). p50/p95 לפי nearest-rank.
import { writeFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { createDevhubGithub, createTtlCache } from '../src/lib/devhub/github.js'
import * as loader from '../src/lib/devhub/hub/loader.js'
import * as progressive from '../src/lib/devhub/hub/progressive.js'
import { createRepoAccess } from '../src/lib/devhub/visibility.js'
import { buildMockOrg, createMockGithubFetch, loadCatalogRepos } from '../src/lib/devhub/testing/mockOrg.js'

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`)
  return i === -1 ? def : process.argv[i + 1]
}
const runs = Number(arg('runs', 20))
const kind = arg('kind', 'issues')
const scenario = arg('scenario', 'default')
const label = arg('label', 'run')
const baseMs = Number(arg('base', 120))
const perNodeMs = Number(arg('per-node', 0.4))
const out = arg('out', null)

const catalogPath = fileURLToPath(new URL('../src/data/developers/catalog.json', import.meta.url))
const catalogRepos = loadCatalogRepos(catalogPath)
const org = buildMockOrg({ catalogRepos })
const searchParams = scenario === 'heavy' ? (kind === 'issues' ? 'state=all&archived=1' : 'state=all&archived=1') : ''

const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]
const fmt = (ms) => `${(ms / 1000).toFixed(2)}s`

async function oneRun(i) {
  const { fetchImpl, stats } = createMockGithubFetch(org, { baseMs, perNodeMs, seed: 100 + i })
  const github = createDevhubGithub({ token: 'mock-token', fetchImpl, cache: createTtlCache() })
  const access = createRepoAccess({ github, org: 'Otzaria', login: 'bench-viewer' })
  const t0 = performance.now()
  let data = await loader.loadHubScreen({ github, access, org: 'Otzaria', catalogRepos, kind, searchParams, progressive: process.env.BENCH_PROGRESSIVE !== '0' })
  const tFirst = performance.now() - t0
  let progress = progressive.startProgress(data)
  let rounds = 0
  // כמו הלקוח: בכל סבב — המשך עמודים + מצב CI של מאגרים שנמסרו ב-ciRepos, עד שאין עוד
  while (typeof loader.loadHubMore === 'function' && (progress.continuation || progressive.pendingCi(progress).length)) {
    rounds += 1
    const ciRepos = progressive.pendingCi(progress)
    data = await loader.loadHubMore({ github, access, org: 'Otzaria', catalogRepos, kind, searchParams, continuation: progress.continuation || [], ciRepos, loaded: progress.items.size })
    progress = progressive.applyMore(progress, data)
    progress = progressive.applyCi(progress, data.ci, ciRepos)
  }
  const view = progressive.summarize(progress, { maxPages: 15, maxItems: 8000 })
  const items = view.items
  data = { ...data, partial: view.partial }
  const tFull = performance.now() - t0
  const payloadKb = Math.round(Buffer.byteLength(JSON.stringify(items)) / 1024)
  return { tFirst, tFull, calls: stats.calls, graphql: stats.graphql, rest: stats.rest, maxInflight: stats.maxInflight, nodes: stats.nodes, items: items.length, partial: Boolean(data.partial), rounds, payloadKb }
}

const results = []
for (let i = 0; i < runs; i += 1) {
  results.push(await oneRun(i))
  process.stderr.write(`run ${i + 1}/${runs}: first ${fmt(results[i].tFirst)} full ${fmt(results[i].tFull)}\n`)
}
const stat = (key) => {
  const sorted = results.map((r) => r[key]).sort((a, b) => a - b)
  return { p50: pct(sorted, 50), p95: pct(sorted, 95), min: sorted[0], max: sorted[sorted.length - 1] }
}
const summary = {
  label, kind, scenario, runs, baseMs, perNodeMs,
  first: stat('tFirst'), full: stat('tFull'),
  calls: results[0].calls, graphql: results[0].graphql, rest: results[0].rest, maxInflight: results[0].maxInflight,
  items: results[0].items, partial: results[0].partial, payloadKb: results[0].payloadKb, rounds: results[0].rounds,
}
console.log(`[${label}] kind=${kind} scenario=${scenario} runs=${runs} items=${summary.items} partial=${summary.partial} calls=${summary.calls} (graphql ${summary.graphql}, rest ${summary.rest}) maxInflight=${summary.maxInflight} payload=${summary.payloadKb}KB`)
console.log(`[${label}] first-content p50=${fmt(summary.first.p50)} p95=${fmt(summary.first.p95)} | full p50=${fmt(summary.full.p50)} p95=${fmt(summary.full.p95)}`)
if (out) writeFileSync(out, JSON.stringify({ summary, results }, null, 2))
