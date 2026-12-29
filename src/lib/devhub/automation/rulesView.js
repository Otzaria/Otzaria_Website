/**
 * תצוגת כללי ההקצאה (§33) — טהור: טיוטת טופס ↔ כלל, ותיאורים בעברית של תנאים, פעולות ומצב. בלי רשת ובלי React, כדי שהמסך
 * יישאר דק והלוגיקה נבדקת. האימות האמיתי תמיד בשרת (rules.validateRule); כאן רק המרה ותצוגה.
 *
 * הבחנה שמוצגת תמיד: "שיוך לתור אחריות" קובע אחראי ניתוב בתווית route:<תור> ואינו משייך מפתח מבצע; "הקצאה למפתח" משייכת assignee.
 */
// בכוונה אין ייבוא מ-rules.js: הוא תלוי ב-node:crypto ולא ייכנס לחבילת הלקוח. rulesView.test.mjs בודק שהרשימות זהות.
export const RULE_ACTION_TYPES = Object.freeze(['routingQueue', 'assign', 'addLabel', 'setArea', 'setPriority', 'setStatus', 'addToProject', 'comment'])
export const RULE_ACTION_LABELS = Object.freeze({
  routingQueue: 'שיוך לתור אחריות', assign: 'הקצאה למפתח', addLabel: 'הוספת תווית', setArea: 'קביעת תחום',
  setPriority: 'קביעת עדיפות', setStatus: 'קביעת סטטוס', addToProject: 'שיוך ללוח העבודה', comment: 'תגובה אוטומטית',
})

export const ROUTE_PREFIX = 'route:'
const split = (s) => [...new Set(String(s || '').split(',').map((x) => x.trim()).filter(Boolean))]
const join = (list) => (list || []).join(', ')

export const SOURCE_HE = Object.freeze({ human: 'אדם', automation: 'אוטומציה', agent: 'סוכן' })
export const REPORT_SOURCE_HE = Object.freeze({ app: 'דיווח מהתוכנה', forum: 'פורום', github: 'GitHub ישירות' })

export const emptyDraft = () => ({
  id: '', name: '', description: '', priority: 100, repos: '', labelsAny: '', labelsAll: '', labelsNone: '', issueTypes: '',
  areas: [], sources: [], reportSources: [], stopOnMatch: false, actions: [{ type: 'routingQueue', queue: '' }],
})

/** כלל שמור → טיוטת טופס (עריכה) */
export function ruleToDraft(rule) {
  const c = rule.conditions || {}
  return {
    id: rule.id, name: rule.name, description: rule.description, priority: rule.priority, repos: join(c.repos), labelsAny: join(c.labels?.any), labelsAll: join(c.labels?.all),
    labelsNone: join(c.labels?.none), issueTypes: join(c.issueTypes), areas: [...(c.areas || [])], sources: [...(c.sources || [])], reportSources: [...(c.reportSources || [])],
    stopOnMatch: Boolean(rule.stopOnMatch), actions: (rule.actions || []).map((a) => ({ ...a })),
    enabled: Boolean(rule.enabled), dryRun: rule.dryRun !== false,
  }
}

/** טיוטת טופס → כלל לשליחה (השרת מאמת; כלל חדש נוצר תמיד כבוי ו-dry-run) */
export function draftToRule(d) {
  return {
    id: String(d.id || '').trim(), name: String(d.name || '').trim(), description: String(d.description || '').trim(),
    priority: Number.parseInt(d.priority, 10), stopOnMatch: Boolean(d.stopOnMatch),
    enabled: Boolean(d.enabled), dryRun: d.dryRun !== false,
    conditions: {
      repos: split(d.repos), issueTypes: split(d.issueTypes), areas: [...(d.areas || [])], sources: [...(d.sources || [])], reportSources: [...(d.reportSources || [])],
      labels: { any: split(d.labelsAny), all: split(d.labelsAll), none: split(d.labelsNone) },
    },
    actions: (d.actions || []).map(cleanAction).filter(Boolean),
  }
}

function cleanAction(a) {
  switch (a?.type) {
    case 'routingQueue': return { type: a.type, queue: String(a.queue || '') }
    case 'assign': return { type: a.type, login: String(a.login || '').trim().replace(/^@/, '') }
    case 'addLabel': return { type: a.type, label: String(a.label || '').trim() }
    case 'setArea': return { type: a.type, area: String(a.area || '') }
    case 'setPriority': return { type: a.type, priority: String(a.priority || '') }
    case 'setStatus': return { type: a.type, status: String(a.status || '') }
    case 'comment': return { type: a.type, value: String(a.value || '').trim() }
    case 'addToProject': return { type: a.type }
    default: return null
  }
}

/** תנאי הכלל כרשימת משפטים בעברית */
export function describeConditions(rule) {
  const c = rule.conditions || {}
  const out = []
  if (c.repos?.length) out.push(`מאגרים: ${join(c.repos)}`)
  if (c.labels?.any?.length) out.push(`אחת מהתגיות: ${join(c.labels.any)}`)
  if (c.labels?.all?.length) out.push(`כל התגיות: ${join(c.labels.all)}`)
  if (c.labels?.none?.length) out.push(`בלי התגיות: ${join(c.labels.none)}`)
  if (c.issueTypes?.length) out.push(`סוג: ${join(c.issueTypes)}`)
  if (c.areas?.length) out.push(`תחום: ${join(c.areas)}`)
  if (c.sources?.length) out.push(`מקור הפריט: ${c.sources.map((s) => SOURCE_HE[s] || s).join(', ')}`)
  if (c.reportSources?.length) out.push(`מקור הדיווח: ${c.reportSources.map((s) => REPORT_SOURCE_HE[s] || s).join(', ')}`)
  return out
}

/** פעולה כמשפט בעברית. תור ניתוב מוצג עם התווית ועם ההבהרה שאינו מפתח מבצע */
export function describeAction(a, queues = {}) {
  switch (a?.type) {
    case 'routingQueue': return `${RULE_ACTION_LABELS.routingQueue}: ${queues[a.queue]?.he || a.queue} (תווית ${ROUTE_PREFIX}${a.queue}; אחראי ניתוב, לא מפתח מבצע)`
    case 'assign': return `${RULE_ACTION_LABELS.assign}: ${a.login} (מפתח מבצע)`
    case 'addLabel': return `${RULE_ACTION_LABELS.addLabel}: ${a.label}`
    case 'setArea': return `${RULE_ACTION_LABELS.setArea}: ${a.area}`
    case 'setPriority': return `${RULE_ACTION_LABELS.setPriority}: ${a.priority}`
    case 'setStatus': return `${RULE_ACTION_LABELS.setStatus}: ${a.status}`
    case 'comment': return `${RULE_ACTION_LABELS.comment}: ${a.value}`
    case 'addToProject': return RULE_ACTION_LABELS.addToProject
    default: return String(a?.type || '')
  }
}

/**
 * מצב הכלל לתצוגה — טקסט מפורש (לא רק צבע): כבוי / מופעל בתוכנית בלבד / מופעל ומבצע.
 * "מבצע" רק כשהכלל לא ב-dry-run וגם ה-dry-run הגלובלי כבוי; גם אז הביצוע כפוף למתגי חבילת הפעולות.
 */
export function ruleStatus(rule, globalDryRun) {
  if (!rule.enabled) return { id: 'off', label: 'כבוי', detail: 'הכלל לא פועל' }
  if (rule.dryRun) return { id: 'dry', label: 'מופעל, תוכנית בלבד', detail: 'מחשב מה היה קורה, אינו כותב ל-GitHub' }
  if (globalDryRun) return { id: 'dry-global', label: 'מופעל, תוכנית בלבד (כל המערכת)', detail: 'מצב תוכנית בלבד פועל בשרת, ולכן לא נכתב דבר' }
  return { id: 'live', label: 'מופעל ומבצע', detail: 'כפוף גם לשערי חבילת הפעולות ולכיבוי החירום' }
}

const OUTCOME_HE = {
  created: 'נוצר', updated: 'עודכן', enabled: 'הופעל', 'saved-disabled': 'נשמר כבוי', deleted: 'נמחק', applied: 'הוחל', 'dry-run': 'תוכנית בלבד', failed: 'נכשל',
  'skipped-conflict': 'דולג (שונה ידנית)', 'inventory-approved': 'אושרה החלה על מלאי קיים', killed: 'נעצר בכיבוי חירום', 'needs-approval': 'ממתין לאישור',
  'inventory-apply-applied': 'הוחלו כללים על מלאי קיים', 'inventory-apply-dry-run': 'החלה על מלאי: תוכנית בלבד', 'inventory-apply-partial': 'החלה על מלאי: חלקית',
}
/** רשומת יומן → שורה בעברית */
export function describeAudit(e) {
  const what = OUTCOME_HE[e.outcome] || e.outcome || 'פעולה'
  return { at: e.at, actor: e.actor || 'מערכת', text: `${what}${e.ruleId ? ` — ${e.ruleId}` : ''}${e.itemKey ? ` (${e.itemKey})` : ''}` }
}
