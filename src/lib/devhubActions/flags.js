/**
 * מתגי חבילת הפעולות של אזור המפתחים — הכול כבוי כברירת מחדל. טהור (מקבל env).
 *
 * DEVELOPER_HUB_ACTIONS_ENABLED   — מתג ראשי. כבוי = ה-API מחזיר 404 והמסך לא מוצג.
 * DEVELOPER_HUB_ACTION_<ID>       — מתג לכל פעולה (למשל DEVELOPER_HUB_ACTION_SET_AREA). כבוי = 403 action_disabled.
 * DEVELOPER_HUB_ACTIONS_DRY_RUN   — מצב "תוכנית בלבד": פועל כברירת מחדל; רק 0/false מכבה אותו ומאפשר כתיבה.
 * GITHUB_DEVHUB_ACTIONS_TOKEN     — טוקן הכתיבה, נפרד בכוונה מטוקן הקריאה (GITHUB_DEVHUB_TOKEN). בלעדיו — רק dry-run.
 * מעבר לכך, DEVELOPER_HUB_ENABLED (המתג של האזור כולו) חייב לפעול.
 */
import { isDevhubEnabled } from '../devhub/flags.js'

const on = (v) => v === '1' || String(v).toLowerCase() === 'true'
const off = (v) => v === '0' || String(v).toLowerCase() === 'false'

/** מזהה פעולה (kebab) → שם המתג שלה */
export const actionFlagName = (id) => `DEVELOPER_HUB_ACTION_${String(id).toUpperCase().replace(/-/g, '_')}`

export function isActionsEnabled(env = process.env) {
  return isDevhubEnabled(env) && on(env.DEVELOPER_HUB_ACTIONS_ENABLED)
}

export function isActionEnabled(id, env = process.env) {
  return isActionsEnabled(env) && on(env[actionFlagName(id)])
}

/** dry-run פועל אלא אם כובה במפורש */
export function isDryRunForced(env = process.env) {
  return !off(env.DEVELOPER_HUB_ACTIONS_DRY_RUN)
}

/**
 * A write token equal to the read token is ignored (dry-run only): reads must never run with write power,
 * and one shared broad token would silently void the separation between them.
 */
export function actionsWriteToken(env = process.env) {
  const token = (env.GITHUB_DEVHUB_ACTIONS_TOKEN || '').trim() || null
  return token && token !== (env.GITHUB_DEVHUB_TOKEN || '').trim() ? token : null
}
