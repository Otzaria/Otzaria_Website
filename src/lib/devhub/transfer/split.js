/**
 * פיצול משימה חוצת מאגרים (§31): משימת האב נשמרת, ובמאגרים שונים נוצרות משימות משנה, מצורפות כ-Sub-issues הנייטיביים
 * של GitHub, עם תלויות ("חסום על ידי") הנייטיביות כשצריך. טהור ברובו: buildSplitPlan (תצוגה מקדימה) ו-computeSplitProgress /
 * evaluateParentClose / guardParentClose הם פונקציות טהורות; executeSplit מריץ את הצעדים דרך יומן הריצה (journal.js).
 *
 * סדר הצעדים (מונע יתומים): כל המשימות נוצרות (עם סימן מזהה בגוף ועם קישור לאב), אחר כך מצורפות לאב, אחר כך תלויות, ולבסוף
 * הערת סיכום באב. כישלון בצעד אחד לא מבטל מה שכבר נוצר: המצב נשמר וההמשך משלים רק את החסר. אין מחיקה או סגירה אוטומטית.
 */
import { createHash } from 'node:crypto'
import { scrubCloneText, visibilityRank } from './clone.js'
import { runSteps } from './journal.js'

const MIN_CHILDREN = 2
const MAX_CHILDREN = 10
const MAX_TITLE = 256
const lc = (s) => String(s ?? '').toLowerCase()
const has = (list, x) => (list || []).some((y) => lc(y) === lc(x))

export const splitMarker = (runId, key) => `<!-- otzaria-split:${runId}:${key} -->`
export const splitNoteMarker = (runId) => `<!-- otzaria-split-note:${runId} -->`

/** מיון טופולוגי; מחזיר null כשיש מחזור */
function topoOrder(keys, deps) {
  const order = []
  const state = new Map()
  const visit = (k) => {
    if (state.get(k) === 2) return true
    if (state.get(k) === 1) return false
    state.set(k, 1)
    for (const d of deps.get(k) || []) if (!visit(d)) return false
    state.set(k, 2)
    order.push(k)
    return true
  }
  for (const k of keys) if (!visit(k)) return null
  return order
}

/**
 * @param {{
 *  parent: { repo:string, number:number, nodeId:string, title:string, url:string, state:string, visibility?:string, existingChildren?: {repo:string, title:string, number:number}[] },
 *  children: { key?:string, repo:string, title:string, scope:string, assignees?:string[], targetVersion?:string|null, labels?:string[], dependsOn?:string[] }[],
 *  targets: Record<string, { found:boolean, archived?:boolean, issuesEnabled:boolean, visibility?:string, labels?:string[], assignableLogins?:string[], milestones?:{title:string, number:number}[] }|undefined>,
 *  requestKey: string,
 * }} input
 */
export function buildSplitPlan({ parent, children, targets, requestKey }) {
  const blockers = []
  const warnings = []
  const block = (code, he) => blockers.push({ code, he })
  const warn = (code, he) => warnings.push({ code, he })

  const runId = createHash('sha256').update(`split|${parent.nodeId}|${requestKey}`).digest('hex').slice(0, 32)
  if (parent.archived) block('parent_archived', 'מאגר האב בארכיון.')
  if (parent.state !== 'open') block('parent_closed', 'משימת האב סגורה. אי אפשר לפצל משימה סגורה.')
  if (children.length < MIN_CHILDREN) block('too_few_children', `פיצול דורש לפחות ${MIN_CHILDREN} משימות משנה.`)
  if (children.length > MAX_CHILDREN) block('too_many_children', `אפשר לפצל ליותר מ-${MAX_CHILDREN} משימות משנה רק בכמה פעולות נפרדות.`)

  const rows = children.map((c, i) => ({ ...c, key: c.key || `c${i + 1}` }))
  const keys = rows.map((r) => r.key)
  if (new Set(keys).size !== keys.length) block('duplicate_key', 'מפתחות משימות המשנה חייבים להיות ייחודיים.')
  const seen = new Set()
  const planned = []
  for (const c of rows) {
    const label = `"${c.title}" (${c.repo})`
    const t = targets?.[c.repo]
    if (!t?.found) block('target_missing', `מאגר היעד של ${label} לא נמצא.`)
    else {
      if (t.archived) block('target_archived', `מאגר היעד של ${label} בארכיון.`)
      if (!t.issuesEnabled) block('issues_disabled', `ב-Issues של ${c.repo} כבויים.`)
    }
    const title = String(c.title ?? '').trim()
    if (!title || title.length > MAX_TITLE) block('title_invalid', `כותרת לא תקינה למשימה ב-${c.repo}.`)
    const scope = scrubCloneText(c.scope, { sourceRepo: parent.repo })
    if (!scope.text) block('scope_missing', `לא הוגדרה תכולה למשימה ${label}.`)
    const dupKey = `${lc(c.repo)}|${lc(title)}`
    if (seen.has(dupKey)) block('duplicate_child', `שתי משימות באותה כותרת ב-${c.repo}: ${title}.`)
    seen.add(dupKey)
    if ((parent.existingChildren || []).some((e) => lc(e.repo) === lc(c.repo) && lc(e.title) === lc(title) && !String(e.body || '').includes(splitMarker(runId, c.key)))) block('child_exists', `לאב כבר יש משימת משנה "${title}" ב-${c.repo} (#${(parent.existingChildren.find((e) => lc(e.repo) === lc(c.repo) && lc(e.title) === lc(title)) || {}).number}).`)

    const assignees = [...new Set(c.assignees || [])]
    for (const a of assignees) if (t?.found && !has(t.assignableLogins, a)) block('assignee_no_access', `למטפל ${a} אין גישה ל-${c.repo}.`)
    if (!assignees.length) warn('no_assignee', `למשימה ${label} לא הוגדר מטפל.`)
    let milestone = null
    if (c.targetVersion) {
      const m = (t?.milestones || []).find((x) => x.title === c.targetVersion)
      if (m) milestone = { title: m.title, number: m.number }
      else block('milestone_missing', `גרסת היעד "${c.targetVersion}" לא קיימת ב-${c.repo}.`)
    }
    const parentRank = visibilityRank(parent.visibility)
    const childRank = visibilityRank(t?.visibility)
    if (parentRank < childRank) block('visibility_mix', `לא ניתן לפצל ממאגר מוגבל יותר ל-${c.repo}: מזהה האב ותכולתו עלולים להיחשף.`)
    // האב פתוח יותר ממאגר המשנה: הערת הסיכום בגוף האב לא תכלול את שם המאגר, המספר והכותרת
    const redactInNote = t?.found !== false && childRank < parentRank
    if (redactInNote) warn('note_redacted', `משימת המשנה ב-${c.repo} במאגר מוגבל יותר מהאב: הערת הסיכום באב לא תכלול את שם המאגר, המספר או הכותרת שלה.`)
    const labels = (c.labels || []).filter((l) => has(t?.labels, l))
    planned.push({ key: c.key, repo: c.repo, title, assignees, labels, milestone, dependsOn: [...new Set(c.dependsOn || [])], scope: scope.text, redactInNote })
  }

  // תלויות
  const depMap = new Map(planned.map((c) => [c.key, c.dependsOn]))
  let cyc = false
  for (const c of planned) {
    for (const d of c.dependsOn) {
      if (d === c.key) block('dependency_self', `המשימה ${c.key} תלויה בעצמה.`)
      else if (!keys.includes(d)) block('dependency_unknown', `המשימה ${c.key} תלויה במפתח לא מוכר: ${d}.`)
    }
    c.dependsOn = c.dependsOn.filter((d) => d !== c.key && keys.includes(d))
  }
  const order = topoOrder(keys, new Map(planned.map((c) => [c.key, c.dependsOn])))
  if (!order) { cyc = true; block('dependency_cycle', 'יש מחזור בתלויות בין משימות המשנה.') }
  void depMap; void cyc

  const out = planned.map((c) => ({
    ...c,
    marker: splitMarker(runId, c.key),
    body: `> משימת משנה של [Otzaria/${parent.repo}#${parent.number}](${parent.url}).\n\n## תכולה\n${c.scope}\n\n${splitMarker(runId, c.key)}`,
  }))
  const dependencies = planned.flatMap((c) => c.dependsOn.map((on) => ({ from: c.key, on })))
  const steps = [
    ...keys.map((k) => ({ id: `create:${k}`, he: `יצירת משימה ${k} ב-${rows.find((r) => r.key === k).repo}` })),
    ...keys.map((k) => ({ id: `attach:${k}`, he: `צירוף ${k} כמשימת משנה של ${parent.repo}#${parent.number}`, dependsOn: [`create:${k}`] })),
    ...dependencies.map((d) => ({ id: `block:${d.from}:${d.on}`, he: `${d.from} חסומה על ידי ${d.on}`, dependsOn: [`create:${d.from}`, `create:${d.on}`] })),
    { id: 'note', he: 'הערת סיכום בגוף האב' },
  ]
  return {
    ok: blockers.length === 0,
    blockers, warnings, runId, order: order ?? keys, children: out, dependencies, steps,
    parent: { repo: parent.repo, number: parent.number, nodeId: parent.nodeId, url: parent.url, title: parent.title },
    parentStays: true,
    progress: { total: out.length, completed: 0, percent: 0 },
    planHash: createHash('sha256').update(JSON.stringify({ parent: [parent.repo, parent.number, parent.nodeId], children: out })).digest('hex'),
  }
}

export const noteBody = (plan, created) => `פוצל ל-${plan.children.length} משימות משנה:\n${plan.order.map((k) => { const c = plan.children.find((x) => x.key === k); const r = created[k]; return c.redactInNote ? '- משימת משנה במאגר מוגבל (הפרטים אינם מוצגים כאן)' : `- [Otzaria/${c.repo}#${r.number}](${r.url}): ${c.title}` }).join('\n')}\n\nהאב נשאר פתוח עד שכל משימות המשנה נסגרות.\n\n${splitNoteMarker(plan.runId)}`

/**
 * @param {{ plan: ReturnType<typeof buildSplitPlan>, github: { createIssue: Function, addSubIssue: Function, addBlockedBy: Function, commentOnIssue: Function, findIssueByMarker: Function, findCommentByMarker: Function }, store: any, now?: () => number, owner?: string }} deps
 */
export async function executeSplit({ plan, github, store, now = Date.now, owner = 'proc', shouldAbort }) {
  if (!plan.ok) return { state: 'blocked', blockers: plan.blockers }
  const byKey = Object.fromEntries(plan.children.map((c) => [c.key, c]))
  const steps = []
  for (const k of plan.order) {
    const c = byKey[k]
    steps.push({
      id: `create:${k}`,
      perform: () => github.createIssue(c.repo, { title: c.title, body: c.body, labels: c.labels, assignees: c.assignees, milestone: c.milestone?.number ?? null }),
      recover: async () => { const f = await github.findIssueByMarker(c.repo, c.marker); return f ? { found: true, result: f } : { found: false } },
    })
  }
  for (const k of plan.order) {
    steps.push({
      id: `attach:${k}`, dependsOn: [`create:${k}`], safeToRetry: true,
      perform: (ctx) => github.addSubIssue(plan.parent.repo, plan.parent.number, ctx.results[`create:${k}`].id),
    })
  }
  for (const d of plan.dependencies) {
    steps.push({
      id: `block:${d.from}:${d.on}`, dependsOn: [`create:${d.from}`, `create:${d.on}`], safeToRetry: true,
      perform: (ctx) => github.addBlockedBy(byKey[d.from].repo, ctx.results[`create:${d.from}`].number, ctx.results[`create:${d.on}`].id),
    })
  }
  steps.push({
    id: 'note', dependsOn: steps.map((s) => s.id),
    perform: (ctx) => {
      const created = Object.fromEntries(plan.order.map((k) => [k, ctx.results[`create:${k}`]]))
      return github.commentOnIssue(plan.parent.repo, plan.parent.number, noteBody(plan, created))
    },
    recover: async () => { const f = await github.findCommentByMarker(plan.parent.repo, plan.parent.number, splitNoteMarker(plan.runId)); return f ? { found: true, result: f } : { found: false } },
  })

  const r = await runSteps({ store, now, owner, runKey: `split:${plan.runId}`, kind: 'split', planHash: plan.planHash, steps, shouldAbort })
  const st = r.run?.steps || {}
  const childStatus = (k) => {
    const create = st[`create:${k}`]?.status
    const attach = st[`attach:${k}`]?.status
    if (create === 'done' && attach === 'done') return 'attached'
    if (create === 'done') return 'created_not_attached'
    if (create === 'failed') return 'failed'
    if (create === 'unknown' || create === 'inflight') return 'unknown'
    return 'pending'
  }
  const children = plan.children.map((c) => {
    const made = r.results?.[`create:${c.key}`]
    return { key: c.key, repo: c.repo, status: childStatus(c.key), number: made?.number ?? null, url: made?.url ?? null }
  })
  return { ...r, children, resumable: r.state === 'partial' }
}

/**
 * התקדמות כוללת. children: [{ key, state: 'open'|'closed', stateReason?, dependsOn?: key[] }]
 */
export function computeSplitProgress(children) {
  const total = children.length
  const closed = children.filter((c) => c.state === 'closed')
  const openKeys = children.filter((c) => c.state !== 'closed').map((c) => c.key)
  const blocked = children.filter((c) => c.state !== 'closed' && (c.dependsOn || []).some((d) => openKeys.includes(d))).map((c) => c.key)
  return {
    total, completed: closed.length, percent: total ? Math.round((closed.length / total) * 100) : 0,
    open: openKeys, blocked, notPlanned: closed.filter((c) => c.stateReason === 'not_planned').map((c) => c.key),
  }
}

/** האם מותר לסגור את האב עכשיו */
export function evaluateParentClose({ children }) {
  const openChildren = children.filter((c) => c.state !== 'closed').map((c) => c.key)
  if (openChildren.length) return { allowed: false, openChildren, he: `אי אפשר לסגור את האב: יש ${openChildren.length} משימות משנה פתוחות.` }
  return { allowed: true, openChildren: [], he: 'כל משימות המשנה סגורות. אפשר לסגור את האב.' }
}

/**
 * האב נסגר (בידי מישהו) כשיש משימות משנה פתוחות: ההמלצה לפתוח מחדש עם הסבר. הביצוע האמיתי כפוף למתג ול-dry-run.
 * סגירה כ"לא מתוכנן" היא החלטה מכוונת ולא נפתחת מחדש.
 */
export function guardParentClose({ parent, children }) {
  if (parent.state !== 'closed' || parent.stateReason === 'not_planned') return { action: 'none', openChildren: [] }
  const { openChildren } = evaluateParentClose({ children })
  if (!openChildren.length) return { action: 'none', openChildren: [] }
  return {
    action: 'reopen', openChildren,
    comment: `האב נפתח מחדש אוטומטית: נסגר כשעוד ${openChildren.length} משימות משנה פתוחות (${openChildren.join(', ')}). אפשר לסגור אותו אחרי שכולן נסגרות.`,
  }
}
