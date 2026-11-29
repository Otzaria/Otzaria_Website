/**
 * על מי מחכה כל PR פתוח — מועבר מסקר הארגון (scripts/38-pr-waiting.mjs, classify) עם הבדיקות שלו,
 * בהסברים בעברית. טהור: מקבל PR בצורת GraphQL (PR_FIELDS למטה).
 *
 * waitingOn:
 *   author         — טיוטה, התבקשו שינויים, בדיקות נכשלו, התנגשות מיזוג
 *   ci             — בדיקות רצות
 *   ready-to-merge — אושר (או אין חובת סקירה), ירוק, ניתן למזג
 *   maintainer     — כל השאר: מחכה לסקירה / להחלטה של מתחזק
 * בנוסף: PR אוטומטי (בוט או ענף של סוכן), ובדיקה בשם "CI result" שדולגה — הבדיקות המלאות לא רצו
 * (חסרה run-ci), וזה לעולם אינו "מוכן למיזוג".
 */
export const BOT_BRANCH = /^(codex|claude|copilot|cursor|devin|renovate|dependabot|auto|bot|sync|update-|gh-readonly)[/-]/i
const BOT_LOGIN = /\[bot\]$|^(otzaria-bot|OtzariaBot|github-actions|renovate|dependabot)$/i
const FAILED = new Set(['FAILURE', 'TIMED_OUT', 'CANCELLED', 'STARTUP_FAILURE', 'ERROR', 'ACTION_REQUIRED'])

export const WAITING_ON = Object.freeze({
  author: { label: 'ממתין לכותב', tone: 'warning' },
  maintainer: { label: 'ממתין למתחזק', tone: 'info' },
  'ready-to-merge': { label: 'מוכן למיזוג', tone: 'success' },
  ci: { label: 'בדיקות רצות', tone: 'neutral' },
})

export const CI_LABELS = Object.freeze({ none: 'אין בדיקות', failing: 'נכשלו', pending: 'רצות', passing: 'עברו', unknown: 'לא ידוע' })

export function classify(pr) {
  const author = pr.author?.login || ''
  const automated = pr.author?.__typename === 'Bot' || BOT_LOGIN.test(author) || BOT_BRANCH.test(pr.headRefName || '')
  const roll = pr.commits?.nodes?.[0]?.commit?.statusCheckRollup
  const ctx = roll?.contexts?.nodes || []
  const failed = ctx.filter((c) => FAILED.has(c.conclusion || c.state)).map((c) => c.name || c.context)
  const pending = ctx.filter((c) => (c.status && c.status !== 'COMPLETED') || c.state === 'PENDING').map((c) => c.name || c.context)
  const skipped = ctx.filter((c) => c.conclusion === 'SKIPPED').map((c) => c.name)
  // The rollup covers checks beyond the first page; a partial list cannot prove all checks ran.
  if (roll?.state === 'FAILURE' && !failed.length) failed.push('בדיקה נוספת ב-GitHub')
  const ci = failed.length ? 'failing' : pending.length || roll?.state === 'PENDING' ? 'pending'
    : roll?.contexts?.pageInfo?.hasNextPage ? 'unknown' : !ctx.length ? 'none' : 'passing'
  // "CI result" שדולג = הבדיקות האמיתיות לא רצו (חסרה תווית השער), לא "עבר"
  const ciDidNotRun = skipped.includes('CI result')
  const reasons = []
  let waitingOn
  if (pr.isDraft) { waitingOn = 'author'; reasons.push('טיוטה') }
  else if (pr.reviewDecision === 'CHANGES_REQUESTED') { waitingOn = 'author'; reasons.push('התבקשו שינויים') }
  else if (ci === 'failing') { waitingOn = 'author'; reasons.push(`בדיקות נכשלו: ${failed.slice(0, 3).join(', ')}`) }
  else if (pr.mergeable === 'CONFLICTING') { waitingOn = 'author'; reasons.push('התנגשות מיזוג') }
  else if (ci === 'pending') { waitingOn = 'ci'; reasons.push('בדיקות רצות') }
  else if ((pr.reviewDecision === 'APPROVED' || pr.reviewDecision == null) && ci === 'passing' && pr.mergeable === 'MERGEABLE' && !ciDidNotRun) {
    waitingOn = 'ready-to-merge'
    reasons.push(pr.reviewDecision === 'APPROVED' ? 'אושר, הבדיקות עברו, ניתן למזג' : 'אין חובת סקירה; הבדיקות עברו; ניתן למזג')
  } else {
    waitingOn = 'maintainer'
    reasons.push(pr.reviewRequests?.nodes?.length ? 'התבקשה סקירה' : 'לא התבקשה סקירה')
  }
  if (ciDidNotRun) reasons.push('CI result דולג: הבדיקות המלאות לא רצו (חסרה התווית run-ci)')
  return { automated, ci, ciDidNotRun, failed, waitingOn, reasons }
}

/** השדות של PR ב-GraphQL שהסיווג והתצוגה צריכים */
export const PR_FIELDS = `number title url isDraft createdAt updatedAt author{login __typename} baseRefName headRefName
 repository{name isPrivate} mergeable reviewDecision
 reviewRequests(first:5){nodes{requestedReviewer{... on User{login} ... on Team{name}}}}
 labels(first:10){nodes{name}} closingIssuesReferences(first:5){nodes{number repository{name owner{login}}}}
 latestReviews(first:5){nodes{author{login} state}}
 commits(last:1){nodes{commit{committedDate statusCheckRollup{state contexts(first:60){pageInfo{hasNextPage} nodes{__typename ... on CheckRun{name conclusion status} ... on StatusContext{context state}}}}}}}`

const DAY_MS = 864e5

/**
 * שורת תצוגה של PR: הסיווג + מה שהתור מציג. heads — מפה "repo:branch" → מספר PR, לזיהוי PR מוערם.
 * @param {object} pr  צורת PR_FIELDS
 * @param {{ defaultBranch?: string|null, heads?: Map<string, number>, now?: number }} [ctx]
 */
export function toPrRow(pr, { defaultBranch = null, heads = new Map(), now = Date.now() } = {}) {
  const repo = pr.repository?.name || null
  const k = classify(pr)
  const lastCommit = pr.commits?.nodes?.[0]?.commit?.committedDate
  const nonDefaultBase = Boolean(defaultBranch) && pr.baseRefName !== defaultBranch
  return {
    repo,
    number: pr.number,
    title: pr.title,
    url: pr.url,
    author: pr.author?.login || null,
    draft: Boolean(pr.isDraft),
    base: pr.baseRefName,
    nonDefaultBase,
    stackedOn: nonDefaultBase ? heads.get(`${repo}:${pr.baseRefName}`) || null : null,
    ...k,
    reviewDecision: pr.reviewDecision ?? null,
    mergeable: pr.mergeable ?? null,
    reviewRequested: (pr.reviewRequests?.nodes || []).map((n) => n.requestedReviewer?.login || n.requestedReviewer?.name).filter(Boolean),
    reviewers: (pr.latestReviews?.nodes || []).filter((x) => x.author?.login && x.author.login !== pr.author?.login).map((x) => ({ login: x.author.login, state: x.state })),
    closes: (pr.closingIssuesReferences?.nodes || []).map((n) => ({ number: n.number, repo: n.repository?.name || repo })),
    labels: (pr.labels?.nodes || []).map((l) => l.name),
    updatedAt: pr.updatedAt || null,
    ageDays: pr.createdAt ? Math.max(0, Math.round((now - Date.parse(pr.createdAt)) / DAY_MS)) : null,
    idleDays: lastCommit ? Math.max(0, Math.round((now - Date.parse(lastCommit)) / DAY_MS)) : null,
  }
}

/**
 * הקבצה לפי מתחזק: PR שממתין למתחזק או מוכן למיזוג (לא אוטומטי) משויך למי שהתבקש לסקור;
 * בלי בקשת סקירה — למתחזקים המשוערים של המאגר (unconfirmed: true); בלי אף אחד — לקבוצת "לא ידוע".
 * @param {object[]} rows  toPrRow
 * @param {Record<string, string[]>} maintainersByRepo  מתחזקים משוערים לפי שם המאגר
 * @returns {{ maintainer: string|null, unconfirmed: boolean, rows: object[] }[]}  ממוין לפי גודל הקבוצה
 */
export function groupByMaintainer(rows, maintainersByRepo = {}) {
  const groups = new Map()
  const add = (maintainer, unconfirmed, row) => {
    const key = `${maintainer ?? ''}|${unconfirmed}`
    const g = groups.get(key) || { maintainer, unconfirmed, rows: [] }
    g.rows.push(row)
    groups.set(key, g)
  }
  for (const row of rows) {
    if (row.automated || !['maintainer', 'ready-to-merge'].includes(row.waitingOn)) continue
    if (row.reviewRequested.length) { for (const m of row.reviewRequested) add(m, false, row); continue }
    const inferred = maintainersByRepo[row.repo] || []
    if (inferred.length) { for (const m of inferred) add(m, true, row); continue }
    add(null, false, row)
  }
  return [...groups.values()].sort((a, b) => b.rows.length - a.rows.length || String(a.maintainer).localeCompare(String(b.maintainer)))
}

/** ספירה לפי waitingOn (בלי PR אוטומטיים) */
export function countWaiting(rows) {
  const out = { author: 0, maintainer: 0, 'ready-to-merge': 0, ci: 0 }
  for (const r of rows) if (!r.automated) out[r.waitingOn] += 1
  return out
}
