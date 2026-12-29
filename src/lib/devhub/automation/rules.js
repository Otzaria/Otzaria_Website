/**
 * מנוע כללי ההקצאה האוטומטית (§33) — טהור: אימות כלל, התאמה, הערכה (מה היה קורה), תצוגה מקדימה. אין רשת ואין כתיבה.
 * הביצוע, ההתמדה והאישורים: rulesRunner.js.
 *
 * מנגנון כללי אחד לכל הארגון (לא אוטומציה לכל מאגר): תנאים על מאגר/ים, תווית/ות, סוג issue, תחום, מקור דיווח או מקור
 * הפריט — משולבים ב-AND — ופעולות: תור ניתוב, הקצאה למפתח, תווית, תחום, עדיפות, סטטוס, שיוך ללוח.
 *
 * עקרונות בטיחות:
 *  - לעולם לא דורס החלטה ידנית: שדה שכבר יש בו ערך (ושלא נכתב בידי האוטומציה) מדולג עם סיבה.
 *  - הפרדה בין אחראי ניתוב (תווית route:<queue>) למפתח (assignee): תור ניתוב אינו משייך אף אחד ואינו מוציא משימה מהפנויות.
 *  - התנגשות בין כללים בשדה בלעדי: הכלל בעדיפות הגבוהה (מספר נמוך) מנצח; השני מדולג עם ציון מי ניצח.
 *  - מפתח יעד נבדק: חייב להיות ידוע, בעל הרשאה במאגר, זמין, ולא עמוס מעבר למכסה. מידע חסר = דילוג, לא ניחוש.
 *  - אי אפשר להגדיר כלל שנוגע בתוויות שאוטומציות קיימות נשענות עליהן (run-ci, automerge...) או שסוגר issue (הושלם).
 *  - כלל חדש נוצר כבוי ו-dry-run; הכללים כולם בלי תנאים (מתאימים לכל דבר) נדחים.
 */
import { createHash } from 'node:crypto'
import { permissionAtLeast } from '../../devhubActions/definitions.js'
import { GITHUB_LOGIN_RE } from '../visibility.js'
import { PRIORITIES, PROJECT_AREAS, PROJECT_STATUSES, STATUS_AWAITING_TRIAGE } from '../projectFields.js'
import { developersOf, ROUTE_LABEL_PREFIX } from './freeTasks.js'

export const RULE_ACTION_TYPES = Object.freeze(['routingQueue', 'assign', 'addLabel', 'setArea', 'setPriority', 'setStatus', 'addToProject', 'comment'])
export const RULE_ACTION_LABELS = Object.freeze({
  routingQueue: 'שיוך לתור אחריות', assign: 'הקצאה למפתח', addLabel: 'הוספת תווית', setArea: 'קביעת תחום',
  setPriority: 'קביעת עדיפות', setStatus: 'קביעת סטטוס', addToProject: 'שיוך ללוח העבודה', comment: 'תגובה אוטומטית',
})
/** תוויות שאוטומציות קיימות בארגון נשענות עליהן — אסור לכללים להוסיף אותן (או להסיר) */
export const PROTECTED_LABELS = Object.freeze(['run-ci', 'automerge', 'goldens-approved', 'ui-baseline', 'flaky-ci'])
/** תווית שמסמנת "אל תפעילו אוטומציה על הפריט הזה" */
export const OPT_OUT_LABELS = Object.freeze(['no-automation', 'manual'])
const CLOSING_STATUSES = new Set(['הושלם'])
const EXCLUSIVE = { routingQueue: 'route', assign: 'assign', setArea: 'area', setPriority: 'priority', setStatus: 'status', addToProject: 'status', comment: 'comment' }
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/
const LABEL_RE = /^[^\u0000-\u001f,]{1,50}$/
const ID_RE = /^[a-z0-9][a-z0-9-]{1,48}$/
const HEBREW = /[֐-׿]/
const lower = (s) => String(s || '').toLowerCase()
const stable = (v) => (v === null || typeof v !== 'object' ? JSON.stringify(v) : Array.isArray(v) ? `[${v.map(stable).join(',')}]` : `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`)
export const digestOf = (v) => createHash('sha256').update(stable(v)).digest('hex').slice(0, 32)

/** מקור הדיווח של הפריט: app (דיווח מהתוכנה), forum, או github */
export function reportSourceOf(item) {
  const labels = (item.labels || []).map(lower)
  if (item.reportLink || labels.includes('from-app') || labels.includes('auto-report')) return 'app'
  if (labels.includes('from-forum') || labels.includes('forum')) return 'forum'
  return 'github'
}

const strList = (v, re, max = 50) => Array.isArray(v) && v.length <= max && v.every((s) => typeof s === 'string' && re.test(s))

/**
 * אימות כלל מקלט לא אמין. מחזיר את הכלל המנורמל או שגיאות בעברית.
 * @param {object} raw
 * @param {{ queues?: object }} [ctx]
 * @returns {{ ok: true, rule: object } | { ok: false, errors: string[] }}
 */
export function validateRule(raw, ctx = {}) {
  const errors = []
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  if (typeof r.id !== 'string' || !ID_RE.test(r.id)) errors.push('מזהה הכלל צריך להיות באנגלית קטנה, ספרות ומקפים (2-49 תווים)')
  const name = typeof r.name === 'string' ? r.name.trim() : ''
  if (!name || name.length > 80) errors.push('נדרש שם לכלל (עד 80 תווים)')
  const description = typeof r.description === 'string' ? r.description.trim() : ''
  if (!description || description.length > 400 || !HEBREW.test(description)) errors.push('נדרש תיאור בעברית (עד 400 תווים)')
  if (!Number.isInteger(r.priority) || r.priority < 1 || r.priority > 1000) errors.push('סדר העדיפות צריך להיות מספר שלם בין 1 ל-1000 (נמוך = קודם)')
  const c = r.conditions && typeof r.conditions === 'object' ? r.conditions : {}
  const lab = c.labels && typeof c.labels === 'object' ? c.labels : {}
  const conditions = {
    repos: c.repos ?? [], issueTypes: c.issueTypes ?? [], areas: c.areas ?? [], sources: c.sources ?? [], reportSources: c.reportSources ?? [],
    labels: { any: lab.any ?? [], all: lab.all ?? [], none: lab.none ?? [] },
  }
  if (!strList(conditions.repos, REPO_RE)) errors.push('רשימת המאגרים אינה תקינה')
  if (!strList(conditions.issueTypes, /^[A-Za-z][A-Za-z -]{0,29}$/)) errors.push('סוגי ה-issue אינם תקינים')
  if (!strList(conditions.areas, /^.{1,40}$/) || conditions.areas.some((a) => !PROJECT_AREAS.includes(a))) errors.push('תחום בתנאי אינו מוכר')
  if (!strList(conditions.sources, /^(human|automation|agent)$/)) errors.push('מקור הפריט צריך להיות human / automation / agent')
  if (!strList(conditions.reportSources, /^(app|forum|github)$/)) errors.push('מקור הדיווח צריך להיות app / forum / github')
  for (const k of ['any', 'all', 'none']) if (!strList(conditions.labels[k], LABEL_RE)) errors.push('רשימת התוויות בתנאי אינה תקינה')
  const hasCondition = conditions.repos.length || conditions.issueTypes.length || conditions.areas.length || conditions.sources.length || conditions.reportSources.length || conditions.labels.any.length || conditions.labels.all.length || conditions.labels.none.length
  if (!errors.length && !hasCondition) errors.push('כלל בלי תנאים היה מתאים לכל פריט — צריך לפחות תנאי אחד')
  const actions = []
  if (!Array.isArray(r.actions) || !r.actions.length || r.actions.length > 6) errors.push('נדרשות בין פעולה אחת לשש פעולות')
  else {
    for (const a of r.actions) {
      const t = a?.type
      if (!RULE_ACTION_TYPES.includes(t)) { errors.push(`סוג פעולה לא מוכר: ${t}`); continue }
      if (t === 'routingQueue') {
        if (typeof a.queue !== 'string' || !ctx.queues || !Object.hasOwn(ctx.queues, a.queue)) errors.push(`תור ניתוב לא מוכר: ${a.queue}`)
        else actions.push({ type: t, queue: a.queue })
      } else if (t === 'assign') {
        if (typeof a.login !== 'string' || !GITHUB_LOGIN_RE.test(a.login)) errors.push('שם משתמש GitHub לא תקין בהקצאה')
        else actions.push({ type: t, login: a.login })
      } else if (t === 'addLabel') {
        if (typeof a.label !== 'string' || !LABEL_RE.test(a.label)) errors.push('שם תווית לא תקין')
        else if (PROTECTED_LABELS.includes(a.label.toLowerCase()) || a.label.toLowerCase().startsWith(ROUTE_LABEL_PREFIX)) errors.push(`אי אפשר להוסיף את התווית ${a.label} בכלל: אוטומציות אחרות נשענות עליה או שהיא שמורה לתורי ניתוב`)
        else actions.push({ type: t, label: a.label })
      } else if (t === 'comment') {
        const value = typeof a.value === 'string' ? a.value.trim() : ''
        if (!value || value.length > 2000) errors.push('נדרש תוכן תגובה אוטומטית עד 2,000 תווים')
        else actions.push({ type: t, value })
      } else if (t === 'setArea') {
        if (!PROJECT_AREAS.includes(a.area)) errors.push(`תחום לא מוכר: ${a.area}`)
        else actions.push({ type: t, area: a.area })
      } else if (t === 'setPriority') {
        if (!PRIORITIES.some((p) => p.value === a.priority)) errors.push(`עדיפות לא מוכרת: ${a.priority}`)
        else actions.push({ type: t, priority: a.priority })
      } else if (t === 'setStatus') {
        if (!PROJECT_STATUSES.includes(a.status)) errors.push(`סטטוס לא מוכר: ${a.status}`)
        else if (CLOSING_STATUSES.has(a.status)) errors.push(`הסטטוס ${a.status} מסמן סיום — כלל אוטומטי אינו מסמן סיום`)
        else actions.push({ type: t, status: a.status })
      } else actions.push({ type: t })
    }
  }
  if (errors.length) return { ok: false, errors: [...new Set(errors)] }
  return {
    ok: true,
    rule: {
      id: r.id, name, description, priority: r.priority,
      enabled: r.enabled === true, dryRun: r.dryRun !== false, stopOnMatch: r.stopOnMatch === true,
      conditions, actions,
      enabledAt: typeof r.enabledAt === 'string' ? r.enabledAt : null,
    },
  }
}

/** האם הפריט עומד בכל התנאים (AND בין סוגי תנאי; בתוך רשימה — OR, חוץ מ-all ו-none) */
export function matchesRule(rule, item) {
  const c = rule.conditions
  const labels = (item.labels || []).map(lower)
  const inList = (list, v) => !list.length || list.some((x) => lower(x) === lower(v))
  if (!inList(c.repos, item.repo)) return false
  if (!inList(c.issueTypes, item.issueType)) return false
  if (!inList(c.areas, item.area)) return false
  if (!inList(c.sources, item.source)) return false
  if (!inList(c.reportSources, reportSourceOf(item))) return false
  if (c.labels.any.length && !c.labels.any.some((l) => labels.includes(lower(l)))) return false
  if (c.labels.all.length && !c.labels.all.every((l) => labels.includes(lower(l)))) return false
  if (c.labels.none.some((l) => labels.includes(lower(l)))) return false
  return true
}

function currentValueOf(field, item) {
  switch (field) {
    case 'route': return (item.labels || []).find((l) => lower(l).startsWith(ROUTE_LABEL_PREFIX)) ?? null
    case 'assign': return developersOf(item).length ? developersOf(item) : null
    case 'area': return item.areaSource === 'project' && item.area ? item.area : null
    case 'priority': return item.priority ?? null
    case 'status': return item.status && item.status !== STATUS_AWAITING_TRIAGE ? item.status : null
    default: return null
  }
}

/** בדיקת זמינות והרשאות של המפתח המיועד. מידע חסר = דילוג (לא מניחים שבסדר) */
export function checkAssignee(login, ctx = {}) {
  const info = ctx.assignees?.[login] ?? ctx.assignees?.[lower(login)]
  if (!info) return { ok: false, code: 'unknown-assignee', he: `אין מידע על ${login} (הרשאה / זמינות) — לא משייכים על סמך ניחוש` }
  if (!info.permission || !permissionAtLeast(info.permission, 'read')) return { ok: false, code: 'no-permission', he: `ל-${login} אין הרשאה במאגר` }
  if (info.available === false) return { ok: false, code: 'unavailable', he: `${login} מסומן כלא זמין` }
  if (ctx.maxLoad != null && info.load != null && info.load >= ctx.maxLoad) return { ok: false, code: 'overloaded', he: `${login} כבר מטפל ב-${info.load} משימות` }
  return { ok: true }
}

/**
 * הערכת כל הכללים על פריט אחד. טהור.
 * @param {object[]} rules  כללים מאומתים (validateRule)
 * @param {object} item  WorkItem של issue
 * @param {{ queues?: object, assignees?: Record<string,{permission:string|null, available?:boolean, load?:number}>, maxLoad?: number, mode?: 'incoming'|'inventory', automationOwned?: Record<string,string[]> }} [ctx]
 */
export function evaluateRules(rules, item, ctx = {}) {
  const planned = []
  const skipped = []
  const matched = []
  const owned = new Set(ctx.automationOwned?.[item.key] || [])
  const claimed = new Map() // שדה בלעדי → { ruleId, valueKey }
  const labelsToAdd = new Map() // label → ruleId
  const skip = (rule, action, code, he, extra = {}) => skipped.push({ ruleId: rule.id, action: action?.type ?? null, code, he, ...extra })
  const optedOut = (item.labels || []).some((l) => OPT_OUT_LABELS.includes(lower(l)))
  if (item.kind !== 'issue' || item.state !== 'open') return { itemKey: item.key, matched, planned, skipped: [{ ruleId: null, action: null, code: 'not-open-issue', he: 'רק issue פתוח' }], ops: [] }

  const ordered = [...rules].filter((r) => r.enabled).sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : 1))
  for (const rule of ordered) {
    if (!matchesRule(rule, item)) continue
    if ((ctx.mode ?? 'incoming') === 'incoming' && rule.enabledAt && Date.parse(item.createdAt) < Date.parse(rule.enabledAt)) {
      skip(rule, null, 'existing-inventory', 'הפריט קדם להפעלת הכלל — החלה על מלאי קיים דורשת אישור נפרד')
      continue
    }
    matched.push(rule.id)
    if (optedOut) { skip(rule, null, 'item-locked', 'הפריט מסומן "אל תפעילו אוטומציה"'); if (rule.stopOnMatch) break; continue }
    for (const action of rule.actions) {
      if (action.type === 'comment' && (ctx.mode ?? 'incoming') !== 'incoming') { skip(rule, action, 'existing-inventory', 'תגובה אוטומטית מיועדת לאיסויים חדשים בלבד'); continue }
      const field = EXCLUSIVE[action.type]
      let value
      if (action.type === 'routingQueue') {
        if (ctx.queues && !Object.hasOwn(ctx.queues, action.queue)) {
          skip(rule, action, 'missing-queue', 'התור אינו מוגדר'); continue
        }
        value = `${ROUTE_LABEL_PREFIX}${action.queue}`
      }
      else if (action.type === 'assign') value = action.login
      else if (action.type === 'addLabel') value = action.label
      else if (action.type === 'setArea') value = action.area
      else if (action.type === 'setPriority') value = action.priority
      else if (action.type === 'setStatus') value = action.status
      else if (action.type === 'comment') value = action.value
      else value = STATUS_AWAITING_TRIAGE

      if (action.type === 'addLabel') {
        if ((item.labels || []).some((l) => lower(l) === lower(value))) { skip(rule, action, 'already', 'התווית כבר קיימת'); continue }
        if (!labelsToAdd.has(value)) labelsToAdd.set(value, rule.id)
        planned.push({ ruleId: rule.id, action, field: 'labels', value, simulated: rule.dryRun })
        continue
      }
      if (field) {
        const prior = claimed.get(field)
        if (prior) {
          if (stable(prior.value) === stable(value)) skip(rule, action, 'duplicate', `כבר נקבע בכלל ${prior.ruleId}`)
          else skip(rule, action, 'conflict', `מתנגש עם הכלל ${prior.ruleId} (עדיפות גבוהה יותר)`, { by: prior.ruleId })
          continue
        }
        const current = currentValueOf(field, item)
        if (action.type === 'addToProject' && item.status != null) { skip(rule, action, 'already', 'הפריט כבר בלוח העבודה'); continue }
        if (current != null && !owned.has(field)) {
          // ערך קיים: אם הוא כבר הערך הרצוי — אין מה לעשות; אחרת זו החלטה ידנית שלא נדרסת
          if (stable(current) === stable(value) || (Array.isArray(current) && current.includes(value))) skip(rule, action, 'already', 'כבר בערך הרצוי')
          else skip(rule, action, 'manual', 'כבר נקבע ערך ידנית — לא נדרס', { current })
          continue
        }
        if (action.type === 'assign') {
          const chk = checkAssignee(action.login, ctx)
          if (!chk.ok) { skip(rule, action, chk.code, chk.he); continue }
        }
        claimed.set(field, { ruleId: rule.id, value })
        planned.push({ ruleId: rule.id, action, field, value, simulated: rule.dryRun })
      }
    }
    if (rule.stopOnMatch) break
  }
  return { itemKey: item.key, nodeId: item.nodeId, matched, planned, skipped, ops: buildOps(item, planned) }
}

/** התוכנית כפעולות של #330 (set-labels מאוחד אחד, ולכל שדה אחר פעולה). simulated = כלל ב-dry-run: לא יבוצע */
export function buildOps(item, planned) {
  const ops = []
  const labelEntries = planned.filter((p) => p.field === 'labels' || p.field === 'route')
  const labelsReal = [...new Set(labelEntries.filter((p) => !p.simulated).map((p) => p.value))]
  const labelsSim = [...new Set(labelEntries.filter((p) => p.simulated).map((p) => p.value))]
  const base = { repo: item.repo, number: item.number }
  if (labelsReal.length) ops.push({ ...base, action: 'set-labels', add: labelsReal, remove: [], expected: [...(item.labels || [])], ruleIds: [...new Set(labelEntries.filter((p) => !p.simulated).map((p) => p.ruleId))], simulated: false })
  if (labelsSim.length) ops.push({ ...base, action: 'set-labels', add: labelsSim, remove: [], expected: [...(item.labels || [])], ruleIds: [...new Set(labelEntries.filter((p) => p.simulated).map((p) => p.ruleId))], simulated: true })
  for (const p of planned) {
    if (p.field === 'labels' || p.field === 'route') continue
    const o = { ...base, ruleIds: [p.ruleId], simulated: p.simulated }
    if (p.field === 'assign') ops.push({ ...o, action: 'assign', assignee: p.value, expected: [...(item.assignees || [])] })
    else if (p.field === 'area') ops.push({ ...o, action: 'set-area', value: p.value, expected: item.areaSource === 'project' ? item.area ?? null : null })
    else if (p.field === 'priority') ops.push({ ...o, action: 'set-priority', value: p.value, expected: item.priority ?? null })
    else if (p.field === 'comment') ops.push({ ...o, action: 'add-comment', kind: 'issue', value: p.value, expected: item.nodeId })
    else if (p.field === 'status') ops.push({ ...o, action: 'set-status', value: p.value, expected: item.status ?? null })
  }
  return ops
}

/**
 * תצוגה מקדימה על קבוצת פריטים: מה כל כלל היה עושה, מה דולג ולמה, וה-digest של התוכנית (הקשר בין התצוגה לאישור).
 */
export function previewRules(rules, items, ctx = {}) {
  const perItem = items.map((i) => evaluateRules(rules, i, ctx)).filter((r) => r.matched.length || r.skipped.length)
  const ops = perItem.flatMap((r) => r.ops.filter((o) => !o.simulated).map((o) => ({ ...o, nodeId: r.nodeId })))
  const perRule = {}
  for (const r of perItem) {
    for (const id of r.matched) perRule[id] ??= { matched: 0, planned: 0, skipped: 0 }
    for (const id of r.matched) perRule[id].matched += 1
    for (const p of r.planned) perRule[p.ruleId].planned += 1
    for (const s of r.skipped) if (s.ruleId && perRule[s.ruleId]) perRule[s.ruleId].skipped += 1
  }
  return {
    perItem, ops, perRule, digest: digestOf(ops.map((o) => [o.nodeId, o.action, o.add, o.assignee, o.value, o.expected])),
    totals: { items: items.length, matchedItems: perItem.filter((r) => r.matched.length).length, ops: ops.length, skipped: perItem.reduce((n, r) => n + r.skipped.length, 0) },
  }
}

/**
 * סמכות ליצור / לשנות / להפעיל כלל, או לאשר החלה על מלאי: מנהל כללי באתר, או מי שיש לו הרשאת maintain לפחות ב-GitHub
 * בכל מאגר שהכלל מגביל אליו. כלל בלי הגבלת מאגר (מתאים לכל הארגון) — מנהל כללי בלבד.
 * @param {{ siteAdmin: boolean, permissionByRepo?: Record<string, string|null> }} who
 * @param {{ conditions: { repos: string[] } }} rule
 */
export function canManageRule(who, rule) {
  if (who?.siteAdmin) return { ok: true }
  const repos = rule?.conditions?.repos || []
  if (!repos.length) return { ok: false, he: 'כלל שחל על כל הארגון דורש מנהל כללי' }
  const lacking = repos.filter((r) => !permissionAtLeast(who?.permissionByRepo?.[r], 'maintain'))
  return lacking.length ? { ok: false, he: `נדרשת הרשאת maintain ב-GitHub במאגרים: ${lacking.join(', ')}` } : { ok: true }
}
