/**
 * מתגי אוטומציית אזור המפתחים — הכול כבוי כברירת מחדל, וה-dry-run דולק כברירת מחדל. טהור (מקבל env).
 *
 * DEVELOPER_HUB_AUTOMATION_ENABLED     — מתג ראשי (בנוסף ל-DEVELOPER_HUB_ENABLED). כבוי = ה-API מחזיר 404.
 * DEVELOPER_HUB_AUTOMATION_<FEATURE>   — TAKE (קח לטיפולי / שחרור / claim), RULES (כללי הקצאה), STATUS (מנוע ההתקדמות).
 * DEVELOPER_HUB_AUTOMATION_DRY_RUN     — "תוכנית בלבד": פועל אלא אם הוגדר במפורש 0/false.
 * DEVELOPER_HUB_AUTOMATION_KILL        — מתג כיבוי חירום: 1/true עוצר כל כתיבה אוטומטית (גם של מנוע הכללים והסטטוסים).
 *
 * כתיבה ל-GitHub עוברת תמיד בנוסף דרך חבילת הפעולות של #330 (DEVELOPER_HUB_ACTIONS_ENABLED + מתג לכל פעולה +
 * טוקן כתיבה + DEVELOPER_HUB_ACTIONS_DRY_RUN) — שני מפתחות, לא אחד.
 */
import { isDevhubEnabled } from '../flags.js'

const on = (v) => v === '1' || String(v).toLowerCase() === 'true'
const off = (v) => v === '0' || String(v).toLowerCase() === 'false'

export const AUTOMATION_FEATURES = Object.freeze(['TAKE', 'RULES', 'STATUS'])

export function isAutomationEnabled(env = process.env) {
  return isDevhubEnabled(env) && on(env.DEVELOPER_HUB_AUTOMATION_ENABLED)
}

/** @param {'TAKE'|'RULES'|'STATUS'} feature */
export function isAutomationFeatureEnabled(feature, env = process.env) {
  return isAutomationEnabled(env) && AUTOMATION_FEATURES.includes(feature) && on(env[`DEVELOPER_HUB_AUTOMATION_${feature}`])
}

export function isAutomationDryRun(env = process.env) {
  return !off(env.DEVELOPER_HUB_AUTOMATION_DRY_RUN)
}

/** מתג הכיבוי מה-env. (מתג הכיבוי השמור ב-DB: loopGuard.js) */
export function isEnvKilled(env = process.env) {
  return on(env.DEVELOPER_HUB_AUTOMATION_KILL)
}
