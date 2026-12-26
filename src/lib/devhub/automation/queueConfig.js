/**
 * תצורת תורי האחריות (src/data/developers/routing-queues.json) — טהור: אימות טיוטה, תיאור למסך הניהול וסידור לקובץ.
 * אין כאן רשת, אין כתיבה ואין מסד נתונים: הקובץ נשאר בריפו (מקור אמת יחיד, עם סקירה ב-PR), והמסך רק עוזר לערוך ולבדוק.
 *
 * עקרונות:
 *  - הכללים זהים ל-normalizeQueues (freeTasksLoader) — מה שהאתר היה טוען, וכל מה שהוא היה זורק בשקט מדווח כאן כבעיה.
 *  - לא ממציאים שמות משתמש וסמכויות: בעלים שאינו בטבלת המתחזקים של הקטלוג מסומן "לא מאומת". הטבלה עצמה "לא מאושרת".
 *  - תור בלי בעלים תקין ולא מקצה אף אחד.
 */
export const QUEUE_NAME_RE = /^[a-z0-9][a-z0-9-]{0,40}$/
export const OWNER_RE = /^[A-Za-z0-9-]{1,39}$/
export const HE_MAX = 60

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

/**
 * @param {unknown} raw
 * @returns {{ queues: Record<string,{he:string, owners:string[]}>, problems: {queue:string|null, field:string, message:string}[] }}
 */
export function validateQueuesDraft(raw) {
  const queues = {}
  const problems = []
  if (!isPlainObject(raw)) {
    problems.push({ queue: null, field: 'root', message: 'התוכן חייב להיות אובייקט JSON (שם תור ← הגדרה).' })
    return { queues, problems }
  }
  for (const [name, q] of Object.entries(raw)) {
    if (!QUEUE_NAME_RE.test(name)) {
      problems.push({ queue: name, field: 'name', message: 'שם תור: אותיות קטנות באנגלית, ספרות ומקפים בלבד (עד 41 תווים), מתחיל באות או בספרה.' })
      continue
    }
    if (!isPlainObject(q)) {
      problems.push({ queue: name, field: 'queue', message: 'הגדרת התור חייבת להיות אובייקט עם he ו-owners.' })
      continue
    }
    const heRaw = typeof q.he === 'string' ? q.he.trim() : ''
    if (!heRaw) problems.push({ queue: name, field: 'he', message: 'חסר שם בעברית; בינתיים יוצג שם התור באנגלית.' })
    else if (heRaw.length > HE_MAX) problems.push({ queue: name, field: 'he', message: `שם בעברית ארוך מ-${HE_MAX} תווים; יקוצר.` })
    const owners = []
    const seen = new Set()
    if (q.owners !== undefined && !Array.isArray(q.owners)) {
      problems.push({ queue: name, field: 'owners', message: 'בעלים חייבים להיות מערך של שמות משתמש GitHub; הערך אינו נטען.' })
    }
    for (const o of Array.isArray(q.owners) ? q.owners : []) {
      if (typeof o !== 'string' || !OWNER_RE.test(o)) {
        problems.push({ queue: name, field: 'owners', message: `בעלים לא תקין: ${typeof o === 'string' ? `"${o.slice(0, 45)}"` : 'ערך שאינו מחרוזת'} (שם משתמש GitHub בלבד).` })
        continue
      }
      const key = o.toLowerCase()
      if (seen.has(key)) { problems.push({ queue: name, field: 'owners', message: `בעלים כפול: ${o}.` }); continue }
      seen.add(key)
      owners.push(o)
    }
    queues[name] = { he: heRaw ? heRaw.slice(0, HE_MAX) : name, owners }
  }
  return { queues, problems }
}

/**
 * שורות להצגה. status של בעלים: 'in-table' (מופיע בטבלת המתחזקים של הקטלוג — עדיין לא מאושר) או 'unverified'.
 * @param {Record<string,{he:string, owners:string[]}>} queues  תוצאת validateQueuesDraft/normalizeQueues
 * @param {{ catalogLogins?: Set<string> }} [opts]  שמות באותיות קטנות
 */
export function describeQueues(queues, { catalogLogins = new Set() } = {}) {
  return Object.entries(queues || {}).map(([name, q]) => ({
    name,
    he: q.he,
    ownerless: !q.owners.length,
    owners: q.owners.map((login) => ({ login, status: catalogLogins.has(login.toLowerCase()) ? 'in-table' : 'unverified' })),
  }))
}

/** טקסט הקובץ: תורים ממוינים לפי שם, שני רווחים, שורה סופית. סדר הבעלים נשמר. */
export function serializeQueues(queues) {
  const sorted = {}
  for (const name of Object.keys(queues || {}).sort()) sorted[name] = { he: queues[name].he, owners: [...queues[name].owners] }
  return `${JSON.stringify(sorted, null, 2)}\n`
}

/** שמות המשתמש שמופיעים בטבלת המתחזקים של הקטלוג (לא מאושרים), באותיות קטנות */
export function catalogLoginSet(catalogRepos) {
  return new Set((catalogRepos || []).flatMap((r) => r.maintainersUnconfirmed || []).map((l) => String(l).toLowerCase()))
}
