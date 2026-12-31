/**
 * מתגי חבילת הפעולות של אזור המפתחים — פעולות פעילות כברירת מחדל בייצור; ערך מפורש גובר. טהור (מקבל env).
 *
 * DEVELOPER_HUB_ACTIONS_ENABLED   — מתג ראשי. כבוי = ה-API מחזיר 404 והמסך לא מוצג.
 * DEVELOPER_HUB_ACTION_<ID>       — מתג לכל פעולה (למשל DEVELOPER_HUB_ACTION_SET_AREA). כבוי = 403 action_disabled.
 * DEVELOPER_HUB_ACTIONS_DRY_RUN   — מצב "תוכנית בלבד": פועל ללא שני טוקנים נפרדים או מחוץ לייצור; ערך מפורש גובר.
 * GITHUB_DEVHUB_ACTIONS_TOKEN     — טוקן הכתיבה, נפרד בכוונה מטוקן הקריאה (GITHUB_DEVHUB_TOKEN). בלעדיו — רק dry-run.
 * מעבר לכך, DEVELOPER_HUB_ENABLED (המתג של האזור כולו) חייב לפעול.
 */
import { defaultDryRun, flagOn, isDevhubEnabled, isUnset, productionDefault } from '../devhub/flags.js'
import { ACTION_IDS } from './definitions.js'

/** מזהה פעולה (kebab) → שם המתג שלה */
export const actionFlagName = (id) => `DEVELOPER_HUB_ACTION_${String(id).toUpperCase().replace(/-/g, '_')}`

export function isActionsEnabled(env = process.env) {
  return isDevhubEnabled(env) && productionDefault(env.DEVELOPER_HUB_ACTIONS_ENABLED, env)
}

export function isActionEnabled(id, env = process.env) {
  if (id === 'approve-transfer' && !isUnset(env.DEVELOPER_HUB_TRANSFER_ENABLED) && !flagOn(env.DEVELOPER_HUB_TRANSFER_ENABLED)) return false
  return isActionsEnabled(env) && ACTION_IDS.includes(id) && productionDefault(env[actionFlagName(id)], env)
}

/** Production defaults to live only with distinct credentials. */
export function isDryRunForced(env = process.env) {
  return defaultDryRun(env.DEVELOPER_HUB_ACTIONS_DRY_RUN, env)
}

/**
 * A write token equal to the read token is ignored (dry-run only): reads must never run with write power,
 * and one shared broad token would silently void the separation between them.
 */
export function actionsWriteToken(env = process.env) {
  const token = (env.GITHUB_DEVHUB_ACTIONS_TOKEN || '').trim() || null
  return token && token !== (env.GITHUB_DEVHUB_TOKEN || '').trim() ? token : null
}
