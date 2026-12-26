/**
 * פעולות ניהול ישירות מתוך הרשימה וחלונית הפרטים (§28) — טהור: מה אפשר לעשות על פריט, איך נבנית הבקשה ל-API של #330
 * (/api/developers/actions) כולל "הערך הנוכחי כפי שהוצג" (expected, לזיהוי שינוי בידי מישהו אחר), איך מתורגמת התשובה
 * להודעה בעברית, ואיך הפריט מתעדכן מקומית אחרי הצלחה (עד שהנתונים נטענים מחדש מ-GitHub).
 *
 * הממשק אינו שער הרשאה: כל פעולה נבדקת שוב בשרת (תפקיד, חשבון GitHub מקושר, הרשאה במאגר, מתג הפעולה, idempotency).
 * פעולה "רגישה" עוברת תמיד תצוגה מקדימה (dry-run, מחזיר את התוכנית המדויקת) ואישור לפני הכתיבה.
 * לקיחה ושחרור עצמי עוברים ב-API האוטומציה (/api/developers/automation), לא כאן — ראו automationBody.
 */
import { GITHUB_LOGIN_RE } from '../visibility.js'
import { classifyFreeTask, developersOf, viewerAction } from '../automation/freeTasks.js'
import { EFFORT_VALUES, ISSUE_TYPES, PRIORITIES, PROJECT_AREAS, PROJECT_STATUSES } from '../projectFields.js'

export const ACTIONS_ENDPOINT = '/api/developers/actions'
export const AUTOMATION_ENDPOINT = '/api/developers/automation'

/**
 * input: סוג הקלט שהממשק מציג. sensitive: תצוגה מקדימה ואישור לפני כתיבה.
 * @type {Readonly<Record<string, { label: string, input: string, sensitive: boolean, hint?: string }>>}
 */
export const INLINE_ACTIONS = Object.freeze({
  assign: { label: 'הוספת מטפל', input: 'login', sensitive: true, hint: 'שם המשתמש ב-GitHub. המטפל מקבל התראה מ-GitHub.' },
  unassign: { label: 'הסרת מטפל', input: 'assignee', sensitive: true },
  'set-labels': { label: 'שינוי תגיות', input: 'labels', sensitive: true, hint: 'תגיות שנשענות עליהן אוטומציות (run-ci ועוד) לא משתנות מכאן בלי לחשוב פעמיים.' },
  'set-issue-type': { label: 'שינוי סוג', input: 'select', sensitive: false },
  'set-priority': { label: 'שינוי עדיפות', input: 'select', sensitive: false },
  'set-effort': { label: 'שינוי Effort', input: 'select', sensitive: false },
  'set-status': { label: 'שינוי סטטוס', input: 'select', sensitive: true },
  'set-area': { label: 'שינוי תחום', input: 'select', sensitive: false },
  'set-milestone': { label: 'שינוי גרסת יעד', input: 'milestone', sensitive: true },
  'add-to-project': { label: 'שיוך ללוח העבודה', input: 'none', sensitive: true },
  'link-reference': { label: 'קישור ל-PR או ל-issue', input: 'reference', sensitive: true, hint: 'נוספת תגובה ב-issue עם ההפניה (מאגר#מספר). GitHub יוצר קישור הדדי.' },
})

export const INLINE_ACTION_IDS = Object.freeze(Object.keys(INLINE_ACTIONS))
/** הפעולות שמוצגות לכל issue, לפי סדר התצוגה בחלונית */
export const ISSUE_ACTION_ORDER = Object.freeze([
  'assign', 'unassign', 'set-labels', 'set-issue-type', 'set-priority', 'set-effort', 'set-status', 'set-area', 'set-milestone', 'add-to-project', 'link-reference',
])

const REFERENCE_RE = /^[A-Za-z0-9._-]{1,100}#[1-9][0-9]{0,9}$/
const lower = (s) => String(s || '').toLowerCase()
export const isSensitive = (id) => Boolean(INLINE_ACTIONS[id]?.sensitive)

/** אפשרויות הבחירה (ערך + תווית) לפעולות בחירה */
export function selectOptions(id, labels = {}) {
  switch (id) {
    case 'set-priority': return PRIORITIES.map((p) => ({ value: p.value, label: p.label }))
    case 'set-effort': return EFFORT_VALUES.map((v) => ({ value: v, label: labels.effort?.[v] ?? v }))
    case 'set-issue-type': return ISSUE_TYPES.map((v) => ({ value: v, label: labels.issueType?.[v] ?? v }))
    case 'set-status': return PROJECT_STATUSES.map((v) => ({ value: v, label: v }))
    case 'set-area': return PROJECT_AREAS.map((v) => ({ value: v, label: v }))
    default: return []
  }
}

/** גרסאות היעד (Milestone) שידועות לכל מאגר, מתוך הפריטים שנטענו: repo(lowercase) → [{ number, title }] */
export function milestoneOptionsByRepo(items) {
  const out = new Map()
  for (const it of items || []) {
    const m = it.milestone
    if (!m?.number) continue
    const key = lower(it.repo)
    const list = out.get(key) ?? []
    if (!list.some((x) => x.number === m.number)) list.push({ number: m.number, title: m.title })
    out.set(key, list)
  }
  return out
}

/** מה הפעולות הזמינות לפריט: issue בלבד (PR נפתח ב-GitHub — מיזוג, Diff וסקירה נשארים שם) */
export function availableActions(item, { actionsEnabled = true } = {}) {
  if (!actionsEnabled || item?.kind !== 'issue') return []
  return ISSUE_ACTION_ORDER.filter((id) => (id === 'unassign' ? (item.assignees || []).length > 0 : true))
}

/** הערך הנוכחי כפי שמוצג בפריט — מה שנשלח כ-expected לזיהוי שינוי מקביל */
export function expectedFor(item, id) {
  switch (id) {
    case 'assign':
    case 'unassign': return [...(item.assignees || [])]
    case 'set-labels': return [...(item.labels || [])]
    case 'set-issue-type': return item.issueType ?? null
    case 'set-priority': return item.priority ?? null
    case 'set-effort': return item.effort ?? null
    case 'set-status': return item.status ?? null
    // התחום שבפריט עשוי להגיע מהמאגר (ולא מהלוח) — ב-GitHub הערך בלוח ריק
    case 'set-area': return item.areaSource === 'project' ? item.area ?? null : null
    case 'set-milestone': return item.milestone?.number ?? null
    case 'add-to-project': return item.status != null || item.areaSource === 'project' ? 'in-project' : null
    default: return null
  }
}

/**
 * אימות קלט בצד הלקוח (הודעה מיידית; השרת מאמת שוב). @returns {{ ok: true } | { ok: false, error: string }}
 * input לפי סוג הפעולה: login / assignee / value / labelsAdd+labelsRemove / milestone / reference
 */
export function validateInlineInput(id, input, item) {
  const bad = (error) => ({ ok: false, error })
  switch (id) {
    case 'assign': {
      const login = String(input?.login || '').trim().replace(/^@/, '')
      if (!GITHUB_LOGIN_RE.test(login)) return bad('שם משתמש GitHub לא תקין.')
      if ((item.assignees || []).some((a) => lower(a) === lower(login))) return bad('המשתמש כבר משויך למשימה.')
      return { ok: true }
    }
    case 'unassign':
      return (item.assignees || []).some((a) => lower(a) === lower(input?.assignee)) ? { ok: true } : bad('בחרו מטפל להסרה.')
    case 'set-labels': {
      const add = splitList(input?.labelsAdd)
      const remove = [...(input?.labelsRemove || [])]
      if (!add.length && !remove.length) return bad('בחרו תגית להוספה או להסרה.')
      if (add.length + remove.length > 10) return bad('עד 10 תגיות בפעולה אחת.')
      if (add.some((l) => remove.includes(l))) return bad('אותה תגית גם להוספה וגם להסרה.')
      return { ok: true }
    }
    case 'set-milestone':
      return input?.milestone === null || Number.isInteger(input?.milestone) ? { ok: true } : bad('בחרו גרסת יעד, או "ללא".')
    case 'link-reference': {
      const ref = String(input?.reference || '').trim()
      if (!REFERENCE_RE.test(ref)) return bad('ההפניה צריכה להיות בצורה מאגר#מספר, למשל otzaria#123.')
      if (lower(ref) === lower(item.key)) return bad('אי אפשר לקשר פריט לעצמו.')
      return { ok: true }
    }
    case 'add-to-project': return { ok: true }
    default:
      return INLINE_ACTIONS[id]?.input === 'select' && selectOptions(id).some((o) => o.value === input?.value) ? { ok: true } : bad('בחרו ערך מהרשימה.')
  }
}

export function splitList(text) {
  return [...new Set(String(text || '').split(',').map((s) => s.trim()).filter(Boolean))]
}

/**
 * גוף הבקשה ל-/api/developers/actions. dryRun=true: תצוגה מקדימה בלבד. אותו idempotencyKey משמש לתצוגה ולביצוע: השרת
 * מפריד ביניהם (preview / write), ולכן אין התנגשות, ושליחה חוזרת של הביצוע מחזירה את אותה תשובה בלי כתיבה כפולה.
 */
export function buildInlineBody(item, id, input, { idempotencyKey, dryRun }) {
  const body = { action: id, repo: item.repo, number: item.number, expected: expectedFor(item, id), dryRun: Boolean(dryRun), idempotencyKey }
  switch (id) {
    case 'assign': body.assignee = String(input.login).trim().replace(/^@/, ''); break
    case 'unassign': body.assignee = input.assignee; break
    case 'set-labels': body.add = splitList(input.labelsAdd); body.remove = [...(input.labelsRemove || [])]; break
    case 'set-milestone': body.value = input.milestone ?? null; break
    case 'link-reference': body.reference = String(input.reference).trim(); break
    case 'add-to-project': break
    default: body.value = input.value
  }
  return body
}

/** גוף בקשת לקיחה / שחרור ל-/api/developers/automation */
export const automationBody = (item, op, clientKey) => ({ op, repo: item.repo, number: item.number, clientKey })

/** מה כפתור "קח לטיפולי / שחרר" עושה לפריט, בלי נתוני בקשות ממתינות (שנטענות רק במסך המשימות הפנויות) */
export function takeActionFor(item, viewerLogin) {
  if (item?.kind !== 'issue') return { id: 'none', he: '', enabled: false }
  const c = classifyFreeTask(item)
  const row = { free: c.free, bucket: c.bucket, pendingClaims: [], developers: developersOf(item) }
  return viewerAction(row, viewerLogin)
}

const CONFLICT_HELP = 'מישהו אחר שינה את הפריט מאז שהרשימה נטענה. הנתונים רועננו; בדקו את הערך הנוכחי ונסו שוב.'
const FAIL_BY_ERROR = {
  forbidden_role: 'הפעולות פתוחות למפתחים ולמנהל כללי בלבד.',
  github_not_linked: 'כדי לבצע פעולה צריך חשבון GitHub מקושר לחשבון באתר.',
  github_permission: 'לחשבון ה-GitHub המקושר אין הרשאה מספיקה במאגר הזה.',
  action_disabled: 'הפעולה הזו כבויה באתר.',
  csrf_rejected: 'הבקשה נדחתה: היא לא נשלחה מתוך האתר.',
  unauthorized: 'יש להתחבר.',
  not_found: 'הפעולות אינן פעילות באתר.',
}

/**
 * תשובת השרת → תוצאה לתצוגה. kind: plan (תצוגה מקדימה) | done | noop | conflict | error.
 * refresh — האם צריך לרענן את הרשימה (הצלחה, או התנגשות שבה הערך כבר שונה ב-GitHub).
 * @param {number} status  0 = אין חיבור
 */
export function describeInlineResult(status, body) {
  if (status === 0) return { kind: 'error', tone: 'error', title: 'אין חיבור לשרת. בדקו את החיבור ונסו שוב.', refresh: false }
  if (body?.ok && body.result === 'dry-run') return { kind: 'plan', tone: 'info', title: 'תוכנית בלבד: זה מה שיישלח ל-GitHub', plan: body.plan || [], refresh: false }
  if (body?.ok && body.result === 'noop') return { kind: 'noop', tone: 'info', title: 'הערך כבר כזה, לא נשלח דבר.', refresh: true }
  if (body?.ok && body.result === 'done') return { kind: 'done', tone: 'info', title: body.replay ? 'הפעולה כבר בוצעה (אותה בקשה).' : 'בוצע.', done: body.done || [], refresh: true }
  if (status === 409) {
    const stateErr = body?.error === 'moved' || body?.error === 'transfer_blocked'
    return { kind: 'conflict', tone: 'warning', title: body?.error === 'idempotency_conflict' ? body.message : stateErr ? body.message : CONFLICT_HELP, current: body?.current, refresh: body?.error === 'conflict' || body?.error === 'moved' }
  }
  if (body?.uncertain) return { kind: 'error', tone: 'error', title: body.message || 'לא ניתן לאמת אם הפעולה הושלמה. בדקו ב-GitHub לפני ניסיון חדש.', uncertain: true, refresh: true }
  const title = FAIL_BY_ERROR[body?.error] || body?.message || 'הפעולה נכשלה.'
  return { kind: 'error', tone: status === 429 || status === 502 || status === 503 ? 'warning' : 'error', title, refresh: false }
}

/** עדכון מקומי של הפריט אחרי הצלחה, כדי שהרשימה תשקף את השינוי גם לפני שהנתונים נטענים מחדש (GitHub מטמין לפי בקשה) */
export function applyInlineChange(item, id, input, { viewerLogin = null, milestones = [] } = {}) {
  switch (id) {
    case 'assign': return { ...item, assignees: [...new Set([...(item.assignees || []), String(input.login).trim().replace(/^@/, '')])] }
    case 'unassign': return { ...item, assignees: (item.assignees || []).filter((a) => lower(a) !== lower(input.assignee)) }
    case 'set-labels': {
      const remove = new Set(input.labelsRemove || [])
      return { ...item, labels: [...new Set([...(item.labels || []).filter((l) => !remove.has(l)), ...splitList(input.labelsAdd)])] }
    }
    case 'set-issue-type': return { ...item, issueType: input.value }
    case 'set-priority': return { ...item, priority: input.value }
    case 'set-effort': return { ...item, effort: input.value }
    case 'set-status': return { ...item, status: input.value }
    case 'set-area': return { ...item, area: input.value, areaSource: 'project' }
    case 'set-milestone': {
      const m = input.milestone == null ? null : milestones.find((x) => x.number === input.milestone)
      return { ...item, milestone: m ? { title: m.title, dueOn: null, number: m.number } : null }
    }
    // מה שהלוח קובע (Status ראשוני) נקרא מ-GitHub ברענון; לא מנחשים אותו כאן
    case 'add-to-project': return item
    case 'take': return { ...item, assignees: [...new Set([...(item.assignees || []), viewerLogin].filter(Boolean))] }
    case 'release': return { ...item, assignees: (item.assignees || []).filter((a) => lower(a) !== lower(viewerLogin)) }
    default: return item
  }
}
