// מסך "סנכרון הלוחות": מהתשובה של GET /api/ingest/control (service.health) לטקסטים שמוצגים. לוגיקה טהורה, בלי React.
// שמות מאגרים לא מוצגים כאן: מנהל האתר אינו בהכרח מי שרשאי לראות מאגר פרטי, ולכן כשל סריקה מוצג כמספר.

import { formatNumber, fullDateText } from '../adminTerms.js'

const UNKNOWN = 'עוד לא נמדד'
const num = (n) => (typeof n === 'number' && Number.isFinite(n) ? formatNumber(n) : UNKNOWN)

/** ארבע המשימות של הקרון, בסדר התדירות */
export const RUN_LABELS = {
  tick: 'עיבוד אירועים',
  incremental: 'השלמת שינויים',
  hourly: 'השוואה שעתית',
  nightly: 'סריקה לילית',
}

/** מצב השירות במשפט אחד: { tone, title, text } — tone לפי ui/Notice */
export function syncState(health) {
  if (health.killed) return { tone: 'error', title: 'הסנכרון עצור', text: 'אירועים חדשים לא נקלטים ושום דבר לא נכתב ללוחות. אחרי ההפעלה הסריקה הבאה תשלים את מה שהוחמץ.' }
  if (health.wiring && !health.wiring.hasGithub) return { tone: 'warning', title: 'אין חיבור ל-GitHub', text: 'חסרים פרטי ההתחברות של ה-App בהגדרות השרת. אירועים נשמרים, אבל אין סריקה ואין כתיבה.' }
  if (health.mode !== 'live') return { tone: 'info', title: 'מצב בדיקה', text: 'השירות מחשב מה היה כותב, ושום דבר לא נכתב ללוחות.' }
  return { tone: 'info', title: 'הסנכרון פועל', text: 'פריטים חדשים ושינויים נכתבים ללוחות.' }
}

/** ההתראות לתצוגה: משפט אחד לכל אחת; כשלי סריקה מאוחדים למספר, בלי שמות מאגרים */
export function alertTexts(alerts = []) {
  const failing = alerts.filter((a) => a.code === 'repo_scan_failing').length
  const text = (a) => {
    if (a.code === 'sync_stale' && RUN_LABELS[a.task]) return `"${RUN_LABELS[a.task]}" לא הסתיימה בהצלחה בזמן הצפוי. לבדוק את הקרון ואת היומן בשרת.`
    if (a.code === 'dead_ops') return `${a.count === 1 ? 'כתיבה אחת ללוח נכשלה' : `${formatNumber(a.count)} כתיבות ללוח נכשלו`} אחרי כל הניסיונות החוזרים.`
    if (a.code === 'dead_webhooks') return `${a.count === 1 ? 'אירוע אחד מ-GitHub לא עובד' : `${formatNumber(a.count)} אירועים מ-GitHub לא עובדו`} אחרי כל הניסיונות החוזרים.`
    return a.he
  }
  const rest = alerts.filter((a) => a.code !== 'repo_scan_failing').map((a) => ({ id: `${a.code}:${a.task ?? ''}`, text: text(a) }))
  if (failing) rest.push({ id: 'repo_scan_failing', text: `${failing === 1 ? 'סריקה של מאגר אחד נכשלת' : `סריקה של ${formatNumber(failing)} מאגרים נכשלת`} שוב ושוב. השמות ביומן השרת.` })
  return rest
}

/** המספרים שבראש המסך. warn — מסומן כשיש מה לבדוק */
export function headlineNumbers(health) {
  const { issues, pullRequests } = health.items
  return [
    { id: 'issues', label: 'משימות שחסרות בלוח', value: num(issues.missing), warn: issues.missing > 0 },
    { id: 'prs', label: 'בקשות מיזוג שחסרות בלוח', value: num(pullRequests.missing), warn: pullRequests.missing > 0 },
    { id: 'queue', label: 'ממתינים לכתיבה', value: num(health.queue.pending + health.queue.inProgress), warn: false },
    { id: 'dead', label: 'פעולות שנכשלו', value: num(health.queue.dead), warn: health.queue.dead > 0 },
  ]
}

/** טבלת הפער בין GitHub ללוחות */
export function gapRows(health) {
  const row = (label, key) => ({ id: key, label, issues: num(health.items.issues[key]), prs: num(health.items.pullRequests[key]) })
  return [
    row('פתוחים ב-GitHub', 'openOnGithub'),
    row('נמצאים בלוח', 'onBoard'),
    row('בדרך ללוח', 'waiting'),
    row('הוסרו מהלוח ביד', 'removedByHuman'),
    row('חסרים', 'missing'),
  ]
}

/** שורות הפירוט: [כותרת, ערך] */
export function detailRows(health, now = Date.now()) {
  const { repos, inbox, writes, breaker } = health
  return [
    ['מאגרים נגישים', `${num(repos.accessible)} מתוך ${num(repos.total)}`],
    ['מאגרים שעוד לא נסרקו', num(repos.notScanned)],
    ['מאגרים שהסריקה שלהם נכשלה', num(repos.failed)],
    ['אירועים שעוד לא עובדו', num(inbox.pending + inbox.inProgress)],
    ['אירועים שנכשלו', num(inbox.dead)],
    ['כתיבות בשעה האחרונה', `${num(writes.lastHour)} מתוך ${num(writes.perHour)}`],
    ...(breaker?.openUntil > now ? [['הכתיבה בהפסקה עד', fullDateText(breaker.openUntil)]] : []),
  ]
}

/** שורה לכל משימת קרון: מתי הסתיימה בהצלחה, ואם ההרצה האחרונה נכשלה */
export function runRows(health) {
  return Object.entries(RUN_LABELS).map(([id, label]) => {
    const run = health.runs?.[id]
    return { id, label, lastOk: run?.lastOkAt ? fullDateText(run.lastOkAt) : 'עוד לא', failed: Boolean(run && !run.ok) }
  })
}
