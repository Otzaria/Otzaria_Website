/**
 * דוח כיסוי: לכל מאגר ולכל סוג פריט (issues / PRs): כמה פתוחים ב-GitHub (open_issues_count, כולל PRs), כמה נקלטו (או מתוכננים
 * ב-dry-run), כמה דולגו ולמה, מצב הסריקה (נסרק / ממתין / נכשל / מוחרג עם נימוק), פעילות המאגר, ו-PRs אוטומטיים מוסתרים.
 * קורא מהאחסון בלבד (אין רשת), ולכן אפשר להפיק אותו גם אחרי ריצת dry-run וגם מול מצב חי. אין בו כותרות או טקסט של פריטים.
 */
import { projectForKind } from '../projects/projectConfig.js'
import { getScanFailure } from './sync.js'
import { inactivity } from './repoPolicy.js'
import { repoDecision } from './repos.js'

const bump = (o, k, n = 1) => { o[k] = (o[k] ?? 0) + n }
const isOpen = (r) => r.state === 'open'

/**
 * @returns {Promise<{generatedAt:string, totals:object, repos:object[], gaps:object[], failures:object[], inactive:string[], excluded:object[]}>}
 */
export async function buildCoverageReport({ store, cfg, projectsCfg, now }) {
  const repos = (await store.listRepos()).sort((a, b) => a.fullName.localeCompare(b.fullName))
  const items = (await Promise.all(['issues', 'pullRequests'].map((k) => store.listItems(k)))).flat()
  const byRepo = new Map()
  for (const it of items) { const a = byRepo.get(it.repoNodeId) ?? []; a.push(it); byRepo.set(it.repoNodeId, a) }

  const totals = { repos: repos.length, covered: 0, pending: 0, failed: 0, excluded: 0, tracked: { issues: { open: 0, closed: 0 }, pullRequests: { open: 0, closed: 0 } }, bySource: {}, hiddenAutomated: 0, mergeReady: 0, waitingOn: {}, signalsMissing: 0 }
  const rows = []
  for (const repo of repos) {
    const decision = repoDecision(repo, cfg)
    const cursor = await store.getCursor(`sweep:${repo.nodeId}`)
    const failure = await getScanFailure(store, repo.nodeId)
    const mine = byRepo.get(repo.nodeId) ?? []
    const row = { repo: repo.fullName, private: repo.private, fork: repo.fork, archived: repo.archived, registryState: repo.state, openOnGithub: repo.openIssuesCount ?? null, tracked: { issues: { open: 0, closed: 0 }, pullRequests: { open: 0, closed: 0 } }, skipped: cursor?.stats?.skipped ?? {}, bySource: {}, hiddenAutomated: 0, mergeReady: 0, waitingOn: {}, signalsMissing: 0 }
    for (const it of mine) {
      const k = it.kind === 'pr' ? 'pullRequests' : 'issues'
      bump(row.tracked[k], isOpen(it) ? 'open' : 'closed')
      bump(row.bySource, it.source ?? 'unknown')
      if (it.hidden) row.hiddenAutomated += 1
      if (it.kind === 'pr' && isOpen(it)) {
        if (it.signals?.mergeReady) row.mergeReady += 1
        if (it.fields?.waiting?.optionName) bump(row.waitingOn, it.fields.waiting.optionName)
        if (!it.signalsAt) row.signalsMissing += 1
      }
    }
    const trackedOpen = row.tracked.issues.open + row.tracked.pullRequests.open
    const skippedOpen = Object.values(row.skipped).reduce((a, b) => a + b, 0)
    row.gap = row.openOnGithub == null ? null : row.openOnGithub - trackedOpen - skippedOpen
    const last = mine.reduce((m, i) => Math.max(m, Date.parse(i.updatedAt ?? 0) || i.lastEventAt || 0), 0)
    row.activity = inactivity(repo, now, cfg.repoPolicy, last ? new Date(last).toISOString() : null)
    if (!decision.include) { row.status = 'excluded'; row.reason = decision.reason; if (decision.policyReason) row.policyReason = decision.policyReason; totals.excluded += 1 }
    else if (failure) { row.status = 'failed'; row.failure = { attempts: failure.attempts, error: failure.error, nextRetryAt: new Date(failure.nextRetryAt).toISOString() }; totals.failed += 1 }
    else if (cursor?.done) { row.status = 'covered'; row.scannedAt = new Date(cursor.completedAt ?? now).toISOString(); totals.covered += 1 }
    else { row.status = 'pending'; totals.pending += 1 }
    for (const k of ['issues', 'pullRequests']) { totals.tracked[k].open += row.tracked[k].open; totals.tracked[k].closed += row.tracked[k].closed }
    for (const [s, n] of Object.entries(row.bySource)) bump(totals.bySource, s, n)
    totals.hiddenAutomated += row.hiddenAutomated; totals.mergeReady += row.mergeReady; totals.signalsMissing += row.signalsMissing
    for (const [w, n] of Object.entries(row.waitingOn)) bump(totals.waitingOn, w, n)
    rows.push(row)
  }
  return {
    generatedAt: new Date(now).toISOString(),
    mode: cfg.dryRun ? 'dry-run' : 'live',
    projects: { issues: projectForKind(projectsCfg, 'issue').number, pullRequests: projectForKind(projectsCfg, 'pr').number, mode: projectsCfg.mode },
    totals,
    repos: rows,
    gaps: rows.filter((r) => r.status === 'covered' && r.gap != null && r.gap !== 0).map((r) => ({ repo: r.repo, gap: r.gap, openOnGithub: r.openOnGithub })),
    failures: rows.filter((r) => r.status === 'failed').map((r) => ({ repo: r.repo, ...r.failure })),
    inactive: rows.filter((r) => r.activity.inactive).map((r) => r.repo),
    excluded: rows.filter((r) => r.status === 'excluded').map((r) => ({ repo: r.repo, reason: r.reason, policyReason: r.policyReason ?? null })),
  }
}

/** תקציר קריא בעברית (טבלה לפי מאגר וסוג פריט). */
export function renderCoverageMarkdown(r) {
  const L = []
  L.push(`# דוח כיסוי קליטה (${r.mode}) — ${r.generatedAt}`, '')
  L.push(`מאגרים: ${r.totals.repos} · נסרקו: ${r.totals.covered} · ממתינים: ${r.totals.pending} · נכשלו: ${r.totals.failed} · מוחרגים: ${r.totals.excluded}`)
  L.push(`פריטים פתוחים שנקלטו: איסויים ${r.totals.tracked.issues.open}, PRs ${r.totals.tracked.pullRequests.open} · סגורים: איסויים ${r.totals.tracked.issues.closed}, PRs ${r.totals.tracked.pullRequests.closed}`)
  L.push(`מקור: ${Object.entries(r.totals.bySource).map(([k, v]) => `${k} ${v}`).join(', ') || '—'} · פריטים אוטומטיים (כולל auto-report) שהתצוגות אמורות להסתיר (-מקור:אוטומציה): ${r.totals.hiddenAutomated} · מועמדים למיזוג (לא על CI בלבד): ${r.totals.mergeReady}`, '')
  L.push('| מאגר | מצב | פתוחים ב-GitHub | איסויים (פתוח/סגור) | PRs (פתוח/סגור) | דולגו | פער |', '|---|---|---|---|---|---|---|')
  for (const x of r.repos) {
    const st = x.status === 'excluded' ? `מוחרג: ${x.reason}` : x.status === 'failed' ? `נכשל (${x.failure.attempts}x)` : x.status === 'covered' ? 'נסרק' : 'ממתין'
    const sk = Object.entries(x.skipped).map(([k, v]) => `${k}:${v}`).join(' ') || '—'
    L.push(`| ${x.repo}${x.private ? ' (פרטי)' : ''}${x.fork ? ' (fork)' : ''} | ${st} | ${x.openOnGithub ?? '?'} | ${x.tracked.issues.open}/${x.tracked.issues.closed} | ${x.tracked.pullRequests.open}/${x.tracked.pullRequests.closed} | ${sk} | ${x.gap ?? '?'} |`)
  }
  if (r.failures.length) L.push('', '## מאגרים שנכשלו', ...r.failures.map((f) => `- ${f.repo}: ${f.error}, ניסיונות ${f.attempts}, ניסיון הבא ${f.nextRetryAt}`))
  if (r.inactive.length) L.push('', `## מאגרים לא פעילים (${r.inactive.length})`, r.inactive.join(', '))
  return `${L.join('\n')}\n`
}
