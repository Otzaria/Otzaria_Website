/**
 * מתגי כלי ההעברה, השכפול והפיצול של אזור המפתחים — פעיל כברירת מחדל בייצור; ערכים מפורשים גוברים. טהור (מקבל env).
 *
 * DEVELOPER_HUB_TRANSFER_ENABLED            — מתג ראשי (בנוסף ל-DEVELOPER_HUB_ENABLED).
 * DEVELOPER_HUB_TRANSFER_CLONE / _SPLIT     — מתג לכל כלי (שכפול, פיצול). כבוי = 403 על התצוגה המקדימה וגם על הביצוע.
 * DEVELOPER_HUB_TRANSFER_DRY_RUN            — "תוכנית בלבד": פועל ללא שני טוקנים נפרדים או מחוץ לייצור; ערך מפורש גובר.
 * DEVELOPER_HUB_TRANSFER_KILL               — מתג חירום: 1/true עוצר כל כתיבה (העברה, שכפול, פיצול), גם בפיילוט.
 * DEVELOPER_HUB_TRANSFER_TEST_REPOS         — רשימה (מופרדת בפסיקים) של מאגרי בדיקה שייעדו במפורש; כתיבה אמיתית מותרת רק בהם.
 * DEVELOPER_HUB_TRANSFER_PRODUCTION_WRITES  — מתיר כתיבה אמיתית גם מחוץ למאגרי הבדיקה. בייצור פעיל עבור איסויים רגילים, אלא אם הוגדרה רשימת פיילוט או ערך מפורש.
 *
 * העברת דיווח אמיתי מהתוכנה (gate.js): DEVELOPER_HUB_TRANSFER_FIX_DEPLOYED (התיקון נפרס) +
 * DEVELOPER_HUB_TRANSFER_FIX_VERIFIED (אומת בפיילוט) + DEVELOPER_HUB_TRANSFER_REAL_REPORTS (החלטה מפורשת של הבעלים).
 * דגל האימות הוא החלטת בעלים, לא הוכחה: השער דורש גם ראיית פיילוט שנרשמה במסד (pilotEvidence.js) — תוצאת transfer-verify שעברה
 * במלואה על דיווח בדיקה בין מאגרי בדיקה. תהליך: תצוגה מקדימה (transfer-preview) ← העברה בפיילוט ← transfer-verify ← נרשמת ראיה ← הבעלים מדליק את הדגל.
 */
import { defaultDryRun, flagOn as on, isDevhubEnabled, productionDefault, isUnset } from '../flags.js'
const REPO_NAME_RE = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/

export const TRANSFER_FEATURES = Object.freeze(['CLONE', 'SPLIT'])

export function isTransferEnabled(env = process.env) {
  return isDevhubEnabled(env) && productionDefault(env.DEVELOPER_HUB_TRANSFER_ENABLED, env)
}

/** @param {'CLONE'|'SPLIT'} feature */
export function isTransferFeatureEnabled(feature, env = process.env) {
  return isTransferEnabled(env) && TRANSFER_FEATURES.includes(feature) && productionDefault(env[`DEVELOPER_HUB_TRANSFER_${feature}`], env)
}

export function isTransferDryRun(env = process.env) {
  return defaultDryRun(env.DEVELOPER_HUB_TRANSFER_DRY_RUN, env) || ((env.NODE_ENV === 'production' || !isUnset(env.DEVELOPER_HUB_ACTIONS_DRY_RUN)) && defaultDryRun(env.DEVELOPER_HUB_ACTIONS_DRY_RUN, env))
}

export function isTransferKilled(env = process.env) {
  return on(env.DEVELOPER_HUB_TRANSFER_KILL)
}

/** מאגרי הבדיקה שיועדו (שמות באותיות קטנות, רק שמות תקינים) */
export function transferTestRepos(env = process.env) {
  return [...new Set(String(env.DEVELOPER_HUB_TRANSFER_TEST_REPOS || '').split(',').map((s) => s.trim()).filter((s) => REPO_NAME_RE.test(s)).map((s) => s.toLowerCase()))]
}

export const isProductionWritesEnabled = (env = process.env) =>
  isUnset(env.DEVELOPER_HUB_TRANSFER_PRODUCTION_WRITES)
    ? env.NODE_ENV === 'production' && isUnset(env.DEVELOPER_HUB_TRANSFER_TEST_REPOS)
    : on(env.DEVELOPER_HUB_TRANSFER_PRODUCTION_WRITES)
export const isTransferFixVerified = (env = process.env) => on(env.DEVELOPER_HUB_TRANSFER_FIX_VERIFIED)
export const isRealReportTransferFlag = (env = process.env) => on(env.DEVELOPER_HUB_TRANSFER_REAL_REPORTS)

/** האם כל המאגרים הם מאגרי בדיקה מיועדים (ורשימה לא ריקה) */
export function allInTestRepos(repos, env = process.env) {
  const test = transferTestRepos(env)
  const list = (repos || []).map((r) => String(r || '').toLowerCase())
  return list.length > 0 && list.every((r) => test.includes(r))
}

/**
 * האם מותר לכתוב באמת (לא תוכנית בלבד) במאגרים האלה: לא כשמתג החירום דלוק; ורק במאגרי בדיקה מיועדים,
 * או אם כתיבות ייצור פעילות. שער דיווחי התוכנה נבדק בנפרד.
 * @returns {{ allowed: boolean, he: string|null }}
 */
export function realWriteScope(repos, env = process.env) {
  if (isTransferKilled(env)) return { allowed: false, he: 'כל הכתיבות כבויות כרגע (מתג חירום).' }
  if (!repos?.length) return { allowed: false, he: 'לא צוין מאגר לכתיבה.' }
  if (allInTestRepos(repos, env) || isProductionWritesEnabled(env)) return { allowed: true, he: null }
  return { allowed: false, he: 'כתיבה אמיתית מותרת כרגע רק במאגר בדיקה שיועד במפורש. המאגר הזה אינו ברשימה, ולכן מוצגת תוכנית בלבד.' }
}
