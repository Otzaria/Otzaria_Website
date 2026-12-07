/**
 * כלל גזירה אחד ל"ממתין לסיווג", "בעבודה" ושאר הסטטוסים, כך שתוויות וסטטוס ה-issue לא יוכלו לסתור זה את זה
 * (מפרט הבעלים §21, §19). טהור — בלי I/O ובלי כתיבה לשום מקום.
 *
 * שרשרת אמת אחת, בכיוון אחד בלבד:
 *
 *   עובדות GitHub (state, הקצאה, PR מקושרים, ממתין למדווח)
 *      └─ deriveStatus ─▶ סטטוס אפקטיבי (שדה Status של ה-Project הוא המאחסן; החלטה ידנית נשמרת)
 *            └─ planMirror ─▶ תווית מראה (לכל היותר אחת, מתוך מפה מוגדרת). התווית אינה קלט לשום דבר.
 *
 * כלומר: אין "סטטוס בתווית" שנכתב בנפרד. אם תווית מראה קיימת, היא פונקציה של הסטטוס האפקטיבי ולא של שום דבר אחר.
 * בלי מפה (ברירת המחדל) אין תוויות מראה כלל — וזה המצב היום: אין בארגון תווית "ממתין לסיווג" או "בעבודה"
 * (data/label-inventory.live.json), ואף תווית לא נוצרת כאן. תווית שחסרה במאגר נרשמת כ"חסומה", לא נוצרת.
 *
 * מה שהמודול הזה לעולם לא עושה: סוגר issue, פותח issue, משנה תווית שלא שייכת לקבוצת המראה (run-ci, automerge וכו').
 * "הושלם" מוחזר רק ל-issue שכבר סגור בפועל (סגירה נגזרת מ-GitHub, לא נגרמת על ידינו; מפרט §18).
 */
import { PROJECT_STATUSES } from '../projectFields.js'
import { classifyLabelFamily } from './labelRules.js'

const [TRIAGE, INFO, READY, WORK, REVIEW, MERGED, DONE] = PROJECT_STATUSES
export const STATUS = Object.freeze({ triage: TRIAGE, info: INFO, ready: READY, work: WORK, review: REVIEW, merged: MERGED, done: DONE })

/**
 * מפת מראה מוצעת — לא פעילה ולא קיימת בארגון. הפעלתה דורשת החלטת מתחזק ויצירת התוויות (owner/מתחזק, לא כאן).
 * שמות באנגלית (כמו כל תוויות הארגון), והעברית בתיאור התווית. ראו label-descriptions-proposal.he.json.
 */
export const CANDIDATE_STATUS_LABELS = Object.freeze({ [TRIAGE]: 'awaiting-triage', [WORK]: 'in-progress' })

const sameOrNewer = (a, b) => Date.parse(a) > Date.parse(b)

/**
 * @typedef {{ state:'open'|'closed', stateReason?:string|null, assignees?:number, linkedPrs?:{state:'open'|'closed', merged?:boolean, draft?:boolean}[],
 *   waitingOnReporter?:boolean, released?:boolean, hardFactAt?:string|null }} Facts
 * @typedef {{ status?:string|null, manual?:boolean, manualAt?:string|null }} Current
 * @returns {{ status:string, reason:string, basis:string, hard:boolean }}
 */
export function deriveStatus(facts, current = {}) {
  const cur = current.status ?? null
  const manual = Boolean(current.manual) && cur != null
  const prs = facts.linkedPrs ?? []
  const openPrs = prs.filter((p) => p.state === 'open')
  const hasMerged = prs.some((p) => p.merged)
  const assigned = (facts.assignees ?? 0) > 0
  const keep = (reason, basis = 'manual-kept') => ({ status: cur, reason, basis, hard: false })
  const out = (status, reason, basis, hard = false) => ({ status, reason, basis, hard })

  if (facts.state === 'closed') {
    const unresolved = facts.stateReason === 'not_planned' || facts.stateReason === 'duplicate'
    const target = hasMerged && !facts.released && !unresolved ? MERGED : DONE
    // עובדה קשה (סגירה/מיזוג) גוברת על החלטה ידנית רק אם קרתה אחריה; בלי זמן ידוע — העובדה גוברת (סגור אינו "בעבודה")
    const newer = !facts.hardFactAt || !current.manualAt || sameOrNewer(facts.hardFactAt, current.manualAt)
    if (manual && cur !== target && !newer) return keep('החלטה ידנית מאוחרת מהסגירה נשמרת')
    return out(target, target === MERGED ? 'נסגר עם PR ממוזג שעוד לא שוחרר' : 'ה-issue סגור', 'closed', true)
  }

  // ממשיכים לפי הכללים הרכים; בהחלטה ידנית רק מדווחים מה היה משתנה
  const soft = (() => {
    if (cur === DONE || (cur === MERGED && !hasMerged)) return out(READY, 'נפתח מחדש אחרי שהושלם', 'reopened')
    if (openPrs.some((p) => !p.draft)) return out(REVIEW, 'יש PR מקושר מוכן לסקירה', 'pr-ready')
    if (openPrs.length) return out(WORK, 'יש PR מקושר בטיוטה', 'pr-draft')
    if (cur === MERGED) return out(MERGED, 'PR ממוזג, ממתין להפצה', 'merged-pending-release')
    if (assigned && (cur == null || cur === TRIAGE || cur === READY)) return out(WORK, 'הוקצה מטפל', 'assigned')
    if (facts.waitingOnReporter) return out(INFO, 'ממתין לתשובת המדווח', 'reporter-wait')
    if (cur == null) return out(TRIAGE, 'issue חדש, עדיין לא סווג', 'default-new')
    if (cur === INFO) return out(TRIAGE, 'המדווח ענה או שאין עוד המתנה', 'reporter-answered')
    if (cur === REVIEW) return hasMerged ? out(REVIEW, 'PR ממוזג, ה-issue עדיין פתוח', 'unchanged') : assigned ? out(WORK, 'אין עוד PR פתוח, נשאר מטפל', 'pr-gone') : out(READY, 'אין PR פתוח ואין מטפל', 'unsupported')
    if (cur === WORK) return assigned || hasMerged ? out(WORK, 'יש מטפל', 'unchanged') : out(READY, 'אין מטפל ואין PR', 'unsupported')
    return out(cur, 'ללא שינוי', 'unchanged')
  })()
  if (manual && soft.status !== cur && soft.basis !== 'reopened') return keep(`החלטה ידנית נשמרת (${soft.reason})`)
  return soft
}

/** הסטטוס האפקטיבי של פריט: מה ש-Project מחזיק, אחרי החלת הכלל. changed=true כשהכלל משנה אותו */
export function resolveEffectiveStatus({ facts, projectStatus = null, manual = false, manualAt = null }) {
  const r = deriveStatus(facts, { status: projectStatus, manual, manualAt })
  return { ...r, from: projectStatus, changed: r.status !== projectStatus }
}

/** תווית המראה של סטטוס לפי מפה (null אם אין) */
export function mirrorLabelsFor(status, map = {}) {
  return map?.[status] ?? null
}

/**
 * תוכנית תוויות לפריט אחד. נוגעת אך ורק בתוויות שבקבוצת המראה (ערכי המפה): מסירה כל תווית מראה שאינה הרצויה
 * ומוסיפה את הרצויה אם היא קיימת במאגר. תווית שחסרה במאגר לא נוצרת — היא מוחזרת ב-blocked.
 * @returns {{ add:string[], remove:string[], blocked:{label:string, why:string}[], desired:string|null }}
 */
export function planMirror({ itemLabels = [], status, map = {}, repoLabels = [] }) {
  const group = [...new Set(Object.values(map || {}))]
  const desired = mirrorLabelsFor(status, map)
  const remove = itemLabels.filter((l) => group.includes(l) && l !== desired)
  const add = []
  const blocked = []
  if (desired && !itemLabels.includes(desired)) {
    if (repoLabels.includes(desired)) add.push(desired)
    else blocked.push({ label: desired, why: 'missing-in-repo' })
  }
  return { add, remove, blocked, desired }
}

/** אימות מפת מראה: סטטוסים מוכרים, תווית אחת לכל סטטוס, ושום תווית קיימת/מוגנת של הארגון */
export function validateStatusLabelMap(map = {}) {
  const seen = new Map()
  for (const [status, label] of Object.entries(map)) {
    if (!PROJECT_STATUSES.includes(status)) throw new Error(`סטטוס לא מוכר במפת התוויות: ${status}`)
    if (typeof label !== 'string' || !label.trim()) throw new Error(`תווית ריקה לסטטוס ${status}`)
    const c = classifyLabelFamily(label)
    if (c.known) throw new Error(`התווית ${label} היא תווית קיימת של הארגון (${c.family}${c.protected ? ', מוגנת' : ''}) ואי אפשר להשתמש בה כתווית סטטוס`)
    if (seen.has(label)) throw new Error(`אותה תווית (${label}) לשני סטטוסים: ${seen.get(label)} ו-${status}`)
    seen.set(label, status)
  }
  return true
}
