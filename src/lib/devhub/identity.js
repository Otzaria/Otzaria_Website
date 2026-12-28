/**
 * הזהות ב-GitHub של הצופה באזור המפתחים — מתאם דק אחד, כדי שהתלות תהיה במקום אחד.
 * מקור האמת: getGithubIdentity(user) מ-src/lib/githubLink.js (קישור חשבון GitHub אופציונלי, #324).
 * צופה בלי חשבון מקושר מקבל null — והאזור מתנהג כמו לצופה אנונימי:
 *   - "המשימות שלי" / "ה-PR שלי" מציגים הסבר שצריך לקשר חשבון (בלי נתונים);
 *   - מאגרים פרטיים לא מוצגים (visibility.js);
 *   - פעולות כתיבה נדחות ב-403 github_not_linked.
 */
import { getGithubIdentity } from '../githubLink.js'
import { GITHUB_LOGIN_RE } from './visibility.js'

export const GITHUB_IDENTITY_AVAILABLE = true

async function defaultResolve(sessionUser) {
  if (!sessionUser?.id) return null
  // ייבוא דינמי: מודול טהור שנבדק בלי mongoose
  const [{ default: connectDB }, { default: User }] = await Promise.all([import('../db.js'), import('../../models/User.js')])
  await connectDB()
  return getGithubIdentity(await User.findById(sessionUser.id).select('githubId githubLogin').lean())
}

/**
 * @param {{ id?: string } | null | undefined} sessionUser
 * @param {{ resolve?: (user: any) => Promise<{id:number, login:string|null}|null>, github?: { restStatus: Function }|null }} [deps]
 *   github — הלקוח לקריאה: כשניתן, ה-login מאומת מול GET /user/{id} (המזהה היציב) ולא נלקח מהשמור באתר.
 * @returns {Promise<{ id: number, login: string } | null>} רק זהות עם login תקין (הוא נכנס לשאילתות חיפוש ולבדיקות הרשאה)
 *
 * למה: ה-login ב-GitHub משתנה, וה-login השמור באתר (githubLogin) מתעדכן רק בקישור מחדש. username ישן משתחרר ואדם אחר יכול לתפוס
 * אותו — ובדיקת הרשאה למאגר פרטי לפי ה-login הישן הייתה בודקת את ההרשאות של אדם אחר. לכן המזהה המספרי הוא הזהות, וה-login
 * הנוכחי נגזר ממנו. המאמת נכשל סגור: חשבון שנמחק, מזהה שלא תואם או GitHub שלא ענה — אין זהות (מאגרים ציבוריים בלבד).
 * הזהות רק מזהה: היא אינה נוגעת בתפקיד באתר ואינה מעניקה הרשאה.
 */
export async function getViewerGithubIdentity(sessionUser, { resolve = defaultResolve, github = null } = {}) {
  if (!sessionUser) return null
  const identity = await resolve(sessionUser)
  if (!identity || !Number.isSafeInteger(identity.id)) return null
  if (!github) {
    if (typeof identity.login !== 'string' || !GITHUB_LOGIN_RE.test(identity.login)) return null
    return { id: identity.id, login: identity.login }
  }
  try {
    const r = await github.restStatus(`/user/${identity.id}`)
    const login = r?.data?.login
    if (r?.status !== 200 || r.data?.id !== identity.id || typeof login !== 'string' || !GITHUB_LOGIN_RE.test(login)) return null
    return { id: identity.id, login }
  } catch (error) {
    console.error('Developer hub: GitHub identity check failed:', error?.message)
    return null
  }
}

/**
 * רק המזהה המספרי היציב (githubId) — לפעולות כתיבה, שבהן ההרשאה נבדקת לפי המזהה ולא לפי ה-login (הוא ניתן לשינוי).
 * @returns {Promise<{ id: number } | null>}
 */
export async function getViewerGithubId(sessionUser, { resolve = defaultResolve } = {}) {
  if (!sessionUser) return null
  const identity = await resolve(sessionUser)
  return Number.isSafeInteger(identity?.id) && identity.id > 0 ? { id: identity.id } : null
}
