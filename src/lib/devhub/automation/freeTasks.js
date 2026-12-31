/**
 * מודל התצוגה של "משימות פנויות" (§32): כל ה-issues שאין להם מטפל, מחולקים ל-6 קבוצות ולא רק good first issue.
 * טהור — מקבל WorkItem (חוזה phase6/WORKITEM-CONTRACT.md) ומחזיר שורות וקבוצות. אין רשת.
 *
 * הבחנה מרכזית: אחראי ניתוב (accountability) אינו המפתח המבצע.
 *  - מפתח מבצע = assignees של ה-issue ב-GitHub (או PR פתוח שמקושר אליו).
 *  - אחראי ניתוב = תור (תווית route:<queue>) ובעליו מתוך הגדרות התורים, או המתחזקים המשוערים של המאגר (inferred).
 *    הוא מוצג בנפרד, ואינו מוציא את המשימה מהרשימה.
 *  - מגבלה מתועדת: ב-GitHub אין הבדל טכני בין assignee "לאחריות" ל-assignee "מפתח". לכן assignee נחשב מפתח, אלא אם
 *    הקורא מסר במפורש ctx.routingOnlyAssignees (התחייבויות שהמערכת עצמה רשמה כאחריות בלבד).
 *
 * קבוצות (precedence מלמעלה): blocked / triage / decision / complex / starter / ready.
 */
import { priorityRank } from '../projectFields.js'

export const ROUTE_LABEL_PREFIX = 'route:'

export const FREE_BUCKETS = Object.freeze([
  { id: 'ready', he: 'מוכנים לפיתוח', hint: 'סווגו, אינם חסומים, ואין מי שמטפל בהם' },
  { id: 'starter', he: 'משימות התחלתיות', hint: 'מתאימות למי שמתחיל' },
  { id: 'complex', he: 'משימות מורכבות', hint: 'גדולות או עם משימות משנה' },
  { id: 'triage', he: 'ממתינים לסיווג', hint: 'טרם סווגו; עדיין לא כדאי לקחת' },
  { id: 'decision', he: 'ממתינים להחלטה או למידע', hint: 'דורשים החלטה של מתחזק או מידע מהמדווח' },
  { id: 'blocked', he: 'חסומים', hint: 'תלויים בפריט אחר שטרם נפתר' },
])

const STARTER_LABELS = /^(good first issue|help wanted|starter|newcomer|למתחילים)$/i
const COMPLEX_LABELS = /^(complex|epic|tracking|מורכב)$/i
const DECISION_LABELS = /^(needs[- ]decision|decision|discussion|rfc|question|ממתין להחלטה)$/i
const TRIAGE_LABELS = /^(needs[- ]triage|triage|ממתין לסיווג)$/i
const lower = (s) => String(s || '').toLowerCase()

/** תור הניתוב של הפריט (תווית route:<queue>) ובעליו מתוך queues: { [queue]: { he, owners:[login] } } */
export function routingOwnerOf(item, queues = {}) {
  const label = (item.labels || []).find((l) => lower(l).startsWith(ROUTE_LABEL_PREFIX))
  if (label) {
    const queue = lower(label.slice(ROUTE_LABEL_PREFIX.length))
    const q = queues[queue]
    return { queue, queueHe: q?.he || queue, owners: [...(q?.owners || [])], inferred: false, source: 'queue' }
  }
  // Exact observed labels are more specific than repository defaults. When
  // multiple labels select different queues, fall back instead of guessing.
  const byLabel = Object.entries(queues).filter(([, q]) => (q.labels || []).some((l) => (item.labels || []).some((x) => lower(x) === lower(l))))
  const byRepo = Object.entries(queues).filter(([, q]) => (q.repos || []).some((r) => lower(r) === lower(item.repo)))
  for (const [source, list] of [['label', byLabel], ['repo', byRepo]]) {
    if (list.length !== 1) continue
    const [queue, q] = list[0]
    return { queue, queueHe: q.he, owners: [...q.owners], inferred: false, source }
  }
  // A configured area is a presentation-only fallback; never fabricate a GitHub label.
  const matches = item.area ? Object.entries(queues).filter(([, q]) => q.he === item.area) : []
  if (matches.length === 1) {
    const [queue, q] = matches[0]
    return { queue, queueHe: q.he, owners: [...q.owners], inferred: false, source: 'area' }
  }
  const inferred = (item.maintainers || []).map((m) => m.login).filter(Boolean)
  return inferred.length ? { queue: null, queueHe: null, owners: inferred, inferred: true, source: 'repo-maintainers' } : null
}

/** המפתחים המבצעים: assignees פחות מי שנרשם במפורש כאחריות בלבד */
export function developersOf(item, routingOnly = new Set()) {
  const skip = new Set([...routingOnly].map(lower))
  return (item.assignees || []).filter((a) => !skip.has(lower(a)))
}

/**
 * @param {object} item  WorkItem של issue
 * @param {{ queues?: object, routingOnlyAssignees?: Iterable<string>, pendingClaims?: Record<string, {by:string, at:string}[]> }} [ctx]
 * @returns {{ free: boolean, reason: string|null, bucket: string|null, reasons: string[] }}
 */
export function classifyFreeTask(item, ctx = {}) {
  if (item.kind !== 'issue') return { free: false, reason: 'not-issue', bucket: null, reasons: [] }
  if (item.state !== 'open') return { free: false, reason: 'closed', bucket: null, reasons: [] }
  if (item.repoArchived) return { free: false, reason: 'repo-not-active', bucket: null, reasons: [] }
  if (developersOf(item, new Set(ctx.routingOnlyAssignees || [])).length) return { free: false, reason: 'assigned', bucket: null, reasons: [] }
  if ((item.linkedPrs || []).some((p) => p.state === 'open' && !p.merged)) return { free: false, reason: 'has-open-pr', bucket: null, reasons: [] }
  if (item.claim && item.claim.source === 'assignee') return { free: false, reason: 'assigned', bucket: null, reasons: [] }

  const labels = item.labels || []
  const reasons = []
  let bucket
  if (item.blocked) { bucket = 'blocked'; reasons.push(item.blockedBy?.length ? `חסום בידי ${item.blockedBy.join(', ')}` : 'מסומן כחסום') }
  else if (item.status === 'ממתין לסיווג' || labels.some((l) => TRIAGE_LABELS.test(l))) { bucket = 'triage'; reasons.push('טרם סווג') }
  else if (item.status === 'ממתין למידע' || labels.some((l) => DECISION_LABELS.test(l)) || item.waitingOn === 'info') { bucket = 'decision'; reasons.push(item.status === 'ממתין למידע' ? 'ממתין למידע מהמדווח' : 'ממתין להחלטה') }
  else if (item.effort === 'L' || item.effort === 'XL' || (item.subIssues?.total ?? 0) > 0 || labels.some((l) => COMPLEX_LABELS.test(l))) { bucket = 'complex'; reasons.push(item.subIssues?.total ? 'כולל משימות משנה' : 'מסומן כגדול או מורכב') }
  else if (item.effort === 'S' || labels.some((l) => STARTER_LABELS.test(l))) { bucket = 'starter'; reasons.push(item.effort === 'S' ? 'מאמץ קטן' : 'מסומן למתחילים') }
  else { bucket = 'ready'; reasons.push('מוכן לפיתוח') }
  return { free: true, reason: null, bucket, reasons }
}

/** מה הצופה יכול לעשות עם השורה: לקחת / לבטל בקשה ממתינה / לשחרר שלקח / שום דבר */
export function viewerAction(row, viewerLogin) {
  const me = lower(viewerLogin)
  if (!me) return { id: 'none', he: 'יש להתחבר כדי לקחת משימה', enabled: false }
  if (row.pendingClaims.some((c) => lower(c.by) === me)) return { id: 'cancel-claim', he: 'ביטול הבקשה', enabled: true }
  if (row.free) return { id: 'take', he: 'קח לטיפולי', enabled: row.bucket !== 'blocked' && row.bucket !== 'triage', disabledReason: row.bucket === 'blocked' ? 'המשימה חסומה' : row.bucket === 'triage' ? 'המשימה טרם סווגה' : null }
  if ((row.developers || []).some((d) => lower(d) === me)) return { id: 'release', he: 'שחרר את המשימה', enabled: true }
  return { id: 'none', he: 'המשימה כבר בטיפול', enabled: false }
}

/**
 * @param {object[]} items  WorkItem (issues; פריטים אחרים נספרים כ-excluded)
 * @param {{ queues?: object, routingOnlyAssignees?: Iterable<string>, pendingClaims?: Record<string, {by:string, at:string}[]>, viewerLogin?: string|null }} [ctx]
 *   pendingClaims — לפי nodeId: בקשות claim ממתינות לאישור (אינן מוציאות את המשימה מהרשימה)
 */
export function buildFreeTasksModel(items, ctx = {}) {
  const excluded = {}
  const rows = []
  for (const item of items) {
    const c = classifyFreeTask(item, ctx)
    if (!c.free) { excluded[c.reason] = (excluded[c.reason] || 0) + 1; continue }
    const row = {
      key: item.key, nodeId: item.nodeId, repo: item.repo, repoHe: item.repoHe, number: item.number, title: item.title, url: item.url,
      bucket: c.bucket, reasons: c.reasons, free: true, priority: item.priority, effort: item.effort, area: item.area, labels: item.labels,
      developers: developersOf(item, new Set(ctx.routingOnlyAssignees || [])),
      routingOwner: routingOwnerOf(item, ctx.queues),
      pendingClaims: (ctx.pendingClaims?.[item.nodeId] || []).map((p) => ({ by: p.by, at: p.at })),
      updatedAt: item.updatedAt,
    }
    rows.push({ ...row, action: viewerAction(row, ctx.viewerLogin) })
  }
  const order = (a, b) => priorityRank(a.priority) - priorityRank(b.priority) || String(b.updatedAt).localeCompare(String(a.updatedAt))
  const groups = FREE_BUCKETS.map((b) => { const r = rows.filter((x) => x.bucket === b.id).sort(order); return { ...b, rows: r, count: r.length } })
  return { groups, total: rows.length, excluded }
}
