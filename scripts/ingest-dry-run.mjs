#!/usr/bin/env node
/**
 * Dry-run של שירות הקליטה מול הארגון החי, בקריאה בלבד. מדפיס ושומר מה היה נוסף לכל לוח, בלי לכתוב דבר:
 * REST: כל בקשה היא `gh api -i -X GET` (ראו githubRead.js). שדות ה-PR (CI, סקירה, mergeable) נשלפים ב-GraphQL כשאילתה בלבד
 * (assertQueryOnly: כל מסמך שאינו שאילתה בודדת נדחה לפני השליחה; מוטציות נדחות). אין כתיבה, ואין שימוש בטוקן כתיבה.
 * הפלט לא מכיל כותרות/גופים של issues או PRs (רק מפתח repo#מספר, כתובת, סוג, מקור וסיבה).
 *
 * שימוש:
 *   node scripts/ingest-dry-run.mjs --out=<file.json> [--issues-project=2] [--prs-project=<n>] [--catalog=<repository-catalog.csv>]
 *     [--org=Otzaria] [--max-requests=<n>] [--no-signals] [--policy=<repo-policy.json>] [--coverage-out=<file.json>] [--md-out=<file.md>]
 * --prs-project: אם לוח ה-PRs כבר קיים. בלעדיו הוא "מתוכנן" (עדיין לא נוצר) וכל ה-PRs נחשבים כחסרים בו.
 */
import fs from 'node:fs'
import { buildConfig } from '../src/lib/projects/projectConfig.js'
import { loadIngestConfig, withAreaMap } from '../src/lib/ingest/config.js'
import { createGhTransport, createGhGraphqlTransport, assertReadOnlyTransport, assertReadOnlyGraphql, createGithubReader } from '../src/lib/ingest/githubRead.js'
import { buildCoverageReport, renderCoverageMarkdown } from '../src/lib/ingest/coverage.js'
import { createMemoryStore } from '../src/lib/ingest/store.memory.js'
import { createOpSink, sweep } from '../src/lib/ingest/sync.js'
import { opWriteCount } from '../src/lib/ingest/planner.js'

const args = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const [k, ...v] = a.slice(2).split('='); return [k, v.length ? v.join('=') : true] }))
const org = args.org || 'Otzaria'
const PLANNED_PRS_NUMBER = 900000001 // מספר מציין-מקום ללוח שעוד לא נוצר; לא נשלח לשום מקום

const env = { ...process.env }
if (args.policy && args.policy !== true) env.OTZ_INGEST_REPO_POLICY = fs.readFileSync(args.policy, 'utf8')
const cfg0 = loadIngestConfig(env, { org })
if (cfg0.writesAllowed) { console.error('ingest-dry-run: refusing to run while OTZ_INGEST_ENABLED=true and OTZ_INGEST_DRY_RUN=false are set. This tool is read-only.'); process.exit(2) }

function parseCsvLine(line) {
  const out = []; let cur = ''; let q = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++ } else if (c === '"') q = false; else cur += c } else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = '' } else cur += c
  }
  out.push(cur); return out
}
const areaByRepo = {}
if (args.catalog) {
  const [head, ...rows] = fs.readFileSync(args.catalog, 'utf8').split(/\r?\n/).filter(Boolean)
  const cols = parseCsvLine(head); const ri = cols.indexOf('repo'); const ai = cols.indexOf('area')
  for (const l of rows) { const c = parseCsvLine(l); if (c[ai]) areaByRepo[c[ri]] = c[ai] }
}
const cfg = withAreaMap(cfg0, areaByRepo)

const issuesNumber = Number(args['issues-project'] || 2)
const prsNumber = args['prs-project'] ? Number(args['prs-project']) : null
const projectsCfg = buildConfig({ org, projects: { issues: { number: issuesNumber }, pullRequests: { number: prsNumber ?? PLANNED_PRS_NUMBER } } })

const transport = assertReadOnlyTransport(createGhTransport())
const gqlTransport = args['no-signals'] ? null : assertReadOnlyGraphql(createGhGraphqlTransport())
const inner = createGithubReader(transport, { gql: gqlTransport, org })

// פריטים שכבר בלוחות (קריאה בלבד, REST). הם מסוננים לפני התכנון וסופרים כ"כבר בלוח".
const existing = { issues: await inner.listProjectContentIds(org, issuesNumber), pullRequests: prsNumber ? await inner.listProjectContentIds(org, prsNumber) : new Set() }
const counters = { alreadyOnBoard: { issues: 0, pullRequests: 0 }, existingPrItemsInLegacyIssuesProject: 0, perRepo: {}, onBoardByRepo: {} }
const github = new Proxy(inner, {
  get(target, prop) {
    if (prop !== 'listItems') { const v = target[prop]; return typeof v === 'function' ? v.bind(target) : v }
    return async (repoRec, opts) => {
      const res = await target.listItems(repoRec, opts)
      const keep = []
      for (const it of res.items) {
        const key = it.kind === 'issue' ? 'issues' : 'pullRequests'
        if (existing[key].has(it.nodeId)) { counters.alreadyOnBoard[key] += 1; counters.onBoardByRepo[repoRec.fullName] = (counters.onBoardByRepo[repoRec.fullName] ?? 0) + 1; continue }
        if (it.kind === 'pr' && existing.issues.has(it.nodeId)) counters.existingPrItemsInLegacyIssuesProject += 1
        keep.push(it)
      }
      return { ...res, items: keep }
    }
  },
})

const store = createMemoryStore()
const now = Date.now()
const sink = createOpSink({ store, cfg, now })
const report = await sweep({ store, github, cfg, projectsCfg, now, sink, maxRequests: args['max-requests'] ? Number(args['max-requests']) : Infinity })

const repos = await store.listRepos()
const repoByNode = new Map(repos.map((r) => [r.nodeId, r]))
const ops = sink.planned
const hiddenIds = new Set((await Promise.all(['issues', 'pullRequests'].map((k) => store.listItems(k)))).flat().filter((r) => r.hidden).map((r) => r.nodeId))
const toAdd = ops.filter((o) => o.type === 'add_item').map((o) => {
  const r = repoByNode.get(o.content.repoNodeId)
  return { key: o.content.key, kind: o.content.kind, project: o.project, url: `https://github.com/${r.fullName}/${o.content.kind === 'pr' ? 'pull' : 'issues'}/${o.content.number}`, source: o.fields.source.optionName, status: o.fields.status?.optionName ?? null, private: r.private, fork: r.fork, hidden: hiddenIds.has(o.content.nodeId) }
})
const by = (xs, f) => xs.reduce((a, x) => { const k = f(x); a[k] = (a[k] ?? 0) + 1; return a }, {})
const perRepo = {}
for (const t of toAdd) { const k = t.key.split('#')[0]; perRepo[k] ??= { issues: 0, prs: 0 }; perRepo[k][t.kind === 'pr' ? 'prs' : 'issues'] += 1 }
const mutations = ops.reduce((s, o) => s + opWriteCount(o), 0)
const prCount = toAdd.filter((t) => t.kind === 'pr').length
const prEnrichment = 0 // שדות ה-PR נמדדים בפועל (GraphQL) וכלולים ב-opWriteCount; אין עוד הערכה
const coverage = await buildCoverageReport({ store, cfg, projectsCfg, now })
// הפער הגולמי כולל פריטים שכבר ב-#2 (לא מתוכננים מחדש). הפער הלא-מוסבר = גולמי פחות אלה; ערך שאינו 0 הוא סחף חי בין הקריאות או פריט שדולג.
for (const row of coverage.repos) { row.alreadyOnBoard = counters.onBoardByRepo[row.repo] ?? 0; row.gapUnexplained = row.gap == null ? null : row.gap - row.alreadyOnBoard }
coverage.gaps = coverage.repos.filter((r) => r.status === 'covered' && r.gapUnexplained).map((r) => ({ repo: r.repo, gap: r.gap, alreadyOnBoard: r.alreadyOnBoard, unexplained: r.gapUnexplained, openOnGithub: r.openOnGithub }))
const prRecords = (await store.listItems('pullRequests')).filter((r) => r.state === 'open')
const dist = (f) => prRecords.reduce((a, r) => { const k = f(r) ?? '(לא נכתב)'; a[k] = (a[k] ?? 0) + 1; return a }, {})
const prSignals = { openPrs: prRecords.length, withSignals: prRecords.filter((r) => r.signalsAt).length, ci: dist((r) => r.fields?.ci?.optionName), review: dist((r) => r.fields?.review?.optionName), conflicts: dist((r) => r.fields?.conflicts?.optionName), waiting: dist((r) => r.fields?.waiting?.optionName), mergeReady: prRecords.filter((r) => r.signals?.mergeReady).length, mergeabilityPending: prRecords.filter((r) => r.signals?.mergeabilityPending).length, draft: prRecords.filter((r) => r.draft).length, hiddenAutomated: prRecords.filter((r) => r.hidden).length }
const perHour = cfg.limits.writesPerHour
const stateCounts = by(repos, (r) => r.state)

const out = {
  generatedAt: new Date(now).toISOString(),
  dryRun: true,
  readOnly: true,
  httpMethods: { ...transport.counts, ...(gqlTransport?.counts ?? {}) },
  requests: inner.requests,
  rateLimit: inner.rate,
  org,
  projects: {
    issues: { number: issuesNumber, itemsAlreadyOnBoard: counters.alreadyOnBoard.issues },
    pullRequests: prsNumber ? { number: prsNumber, itemsAlreadyOnBoard: counters.alreadyOnBoard.pullRequests } : { number: null, status: 'planned, not created yet', existingPrItemsInProject2: counters.existingPrItemsInLegacyIssuesProject, note: 'ה-PRs שכבר ב-#2 יועברו בשלב M2; הקליטה אידמפוטנטית (addProjectV2ItemById על פריט קיים מחזיר אותו)' },
  },
  policy: { excludeLabels: cfg.excludeLabels, closedBackfillDays: cfg.policy.closedBackfillDays, closedWindowDays: cfg.policy.closedWindowDays, repoPolicy: { excludes: Object.values(cfg.repoPolicy.repos).filter((r) => r.mode === 'exclude').map((r) => ({ repo: r.name, reason: r.reason })), automated: cfg.repoPolicy.defaults.automated, inactiveAfterDays: cfg.repoPolicy.defaults.inactiveAfterDays }, limits: cfg.limits },
  registry: { total: repos.length, byState: stateCounts, private: repos.filter((r) => r.private).length, forks: repos.filter((r) => r.fork).length, forksCovered: repos.filter((r) => r.fork && coverage.repos.find((c) => c.repo === r.fullName)?.status === 'covered').length, discoveryComplete: report.discovery?.complete ?? null },
  sweep: { reposSwept: report.reposSwept, reposCovered: report.reposCovered, enrichment: report.enrichment, enrichmentFailedRepos: report.enrichmentFailedRepos ?? [], reposSkipped: report.reposSkipped, items: report.items, byDecision: report.byDecision, skipped: report.skipped, failedRepos: report.failedRepos, partial: report.partial, stoppedBy: report.stoppedBy },
  totals: {
    wouldAdd: toAdd.length,
    issues: toAdd.filter((t) => t.kind === 'issue').length,
    prs: prCount,
    openItems: toAdd.filter((t) => t.status !== 'מוזג' && t.status !== 'נסגר' && t.status !== null).length,
    closedRecent: toAdd.filter((t) => t.status === 'מוזג' || t.status === 'נסגר' || t.status === null).length,
    bySource: by(toAdd, (t) => t.source),
    hiddenInViews: { issues: toAdd.filter((t) => t.kind === 'issue' && t.hidden).length, prs: toAdd.filter((t) => t.kind === 'pr' && t.hidden).length },
    byProject: by(toAdd, (t) => t.project),
    perRepo,
    prSignals,
  },
  writeEstimate: {
    mutationsFromRestData: mutations,
    prEnrichmentMutations: prEnrichment,
    totalMutations: mutations + prEnrichment,
    writesPerHour: perHour,
    hoursAtConfiguredRate: Number(((mutations + prEnrichment) / perHour).toFixed(1)),
    hoursAtHardLimit500: Number(((mutations + prEnrichment) / 500).toFixed(1)),
  },
  coverage: { totals: coverage.totals, failures: coverage.failures, gaps: coverage.gaps, inactive: coverage.inactive, excluded: coverage.excluded, repos: coverage.repos },
  toAdd,
}
if (args['coverage-out'] && args['coverage-out'] !== true) fs.writeFileSync(args['coverage-out'], `${JSON.stringify(coverage, null, 2)}\n`, 'utf8')
if (args['md-out'] && args['md-out'] !== true) fs.writeFileSync(args['md-out'], renderCoverageMarkdown(coverage), 'utf8')
if (args.out && args.out !== true) fs.writeFileSync(args.out, `${JSON.stringify(out, null, 2)}\n`, 'utf8')
const { toAdd: _t, coverage: _c, ...summary } = out
console.log(JSON.stringify(summary, null, 2))
console.error(`dry-run: would add ${toAdd.length} items (${out.totals.issues} issues, ${prCount} PRs); ${mutations + prEnrichment} writes ~ ${out.writeEstimate.hoursAtConfiguredRate}h at ${perHour}/h; ${inner.requests} read requests${args.out ? `; saved ${args.out}` : ''}`)
