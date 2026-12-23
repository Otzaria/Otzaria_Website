/**
 * איזה לוח עבודה (GitHub Project) שייך לכל סוג פריט באזור המפתחים: issue ← לוח ה-Issues, PR ← לוח ה-PRs. לשרת בלבד (קורא process.env;
 * רכיבי דפדפן מייבאים רק את projectFields.js). המספרים מגיעים מהתצורה המרכזית (../projects/projectConfig.js):
 *   בלי משתני סביבה                                         ← לוח יחיד, 2, כמו תמיד
 *   OTZ_PROJECT_ISSUES_NUMBER + OTZ_PROJECT_PRS_NUMBER      ← שני לוחות (או OTZ_PROJECTS_CONFIG, JSON)
 * תצורה פגומה זורקת שגיאה, ולא חוזרת בשקט ללוח 2: כתיבה ללוח הלא נכון גרועה מפעולה שנכשלה.
 *
 * שדות ה-PR (CI, סקירה, התנגשויות, ממתין) אינם נקראים מהלוח: מרכז העבודה גוזר אותם ישירות מ-GitHub (prWaiting.js), וזה מקור טרי יותר.
 */
import { findProjectItem, idKind, loadProjectsConfig, ProjectConfigError, projectForKind } from '../projects/projectConfig.js'
import { AREA_FIELD, PRIORITY_FIELD, STATUS_FIELD, WAITING_FIELD } from './projectFields.js'

const ENV_KEYS = ['OTZ_PROJECTS_CONFIG', 'OTZ_PROJECT_ISSUES_NUMBER', 'OTZ_PROJECT_PRS_NUMBER', 'OTZ_PROJECT_NUMBER']
const CONTENT_ID_KIND = { issue: 'issue', pr: 'pullRequest' }
let cached = null

/** שאילתות האתר כתובות עם שמות השדות הקבועים. תצורה עם שם אחר הייתה מחזירה ערכים ריקים בשקט, ולכן נדחית. */
function assertFieldNames(cfg) {
  const { status, area, waiting } = cfg.projects.issues.fields
  for (const [got, want] of [[status.name, STATUS_FIELD], [area.name, AREA_FIELD], [waiting.name, WAITING_FIELD], [cfg.issueFields.priority.name, PRIORITY_FIELD]]) {
    if (got !== want) throw new ProjectConfigError('field_name_unsupported', `האתר קורא את השדה "${want}", ובתצורה הוא נקרא "${got}"`, { got, want })
  }
}

/** התצורה הנוכחית (ממוטמנת לפי ערכי המשתנים). */
export function boardsConfig(env = process.env) {
  const key = JSON.stringify(ENV_KEYS.map((k) => env[k] ?? null))
  if (cached?.key !== key) {
    const cfg = loadProjectsConfig(env)
    assertFieldNames(cfg)
    cached = { key, cfg }
  }
  return cached.cfg
}

/** הלוח של סוג הפריט: 'issue' | 'pr'. */
export const boardFor = (kind) => projectForKind(boardsConfig(), kind)

/** שורת הלוח של צומת issue / PR, רק מהלוח ששייך לסוגו. צומת עם מזהה של הסוג השני נדחה. */
export function metaBoardItem(node, kind) {
  const got = idKind(node?.id)
  if ((got === 'issue' || got === 'pullRequest') && got !== CONTENT_ID_KIND[kind]) throw new ProjectConfigError('wrong_id_kind', `צפוי ${kind}, התקבל מזהה מסוג ${got}`, { expected: kind, got })
  return findProjectItem(boardsConfig(), node, kind)
}
