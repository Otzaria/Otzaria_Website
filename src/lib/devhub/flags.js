/**
 * מתגי אזור המפתחים (/library/developers). טהור — מקבל את env כדי שיהיה ניתן לבדיקה.
 *
 * DEVELOPER_HUB_ENABLED — המתג הראשי. כבוי כברירת מחדל (גם כשלא מוגדר); רק 1/true מפעיל.
 * כבוי = כל /library/developers/** מחזיר 404, והקישור בתפריט החשבון לא מוצג.
 * הקישור בתפריט נקבע בזמן הבנייה (next.config.ts → DEVELOPER_HUB_NAV), כי תפריט החשבון הוא רכיב לקוח;
 * שינוי המתג בלי בנייה מחדש משנה רק את הדפים (404), לא את הקישור.
 */
const on = (v) => v === '1' || String(v).toLowerCase() === 'true'

export function isDevhubEnabled(env = process.env) {
  return on(env.DEVELOPER_HUB_ENABLED)
}

/** נתיב של אזור המפתחים (/library/developers או מתחתיו) — לשער ב-proxy כשהאזור כבוי */
export function isDevhubPath(path) {
  const p = String(path || '')
  return p === '/library/developers' || p.startsWith('/library/developers/')
}

export const DEVHUB_ORG = 'Otzaria'
// המאגרים שבתור הסקירה כברירת מחדל (מאגרי הפיילוט של הסקר); DEVELOPER_HUB_REVIEW_REPOS מחליף
export const DEFAULT_REVIEW_REPOS = Object.freeze(['otzaria', 'otzaria-library', 'Otzaria_Website', 'OtzariaLinker'])
const REPO_NAME_RE = /^[A-Za-z0-9._-]{1,100}$/

/**
 * הגדרות הקריאה מ-GitHub (לשוניות "משימות פתוחות", "תור סקירה" ואלה שאחריהן).
 * GITHUB_DEVHUB_TOKEN — טוקן קריאה בלבד ונפרד בכוונה מטוקן הבוט (GITHUB_APP_ID ו-DICTA_LIBRARY_GITHUB_TOKEN):
 * לבוט יש הרשאות כתיבה, ואזור המפתחים לא כותב ל-GitHub כלל. בלי הטוקן הלשוניות מציגות "לא מוגדר" —
 * בלי נתוני דמה.
 * @returns {{ token: string|null, org: string, reviewRepos: string[] }}
 */
export function getDevhubGithubConfig(env = process.env) {
  const token = (env.GITHUB_DEVHUB_TOKEN || '').trim() || null
  const custom = String(env.DEVELOPER_HUB_REVIEW_REPOS || '').split(',').map((s) => s.trim()).filter((s) => REPO_NAME_RE.test(s))
  return { token, org: DEVHUB_ORG, reviewRepos: custom.length ? [...new Set(custom)] : [...DEFAULT_REVIEW_REPOS] }
}

export function isDevhubGithubConfigured(env = process.env) {
  return Boolean(getDevhubGithubConfig(env).token)
}
