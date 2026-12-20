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
 * @param {{ resolve?: (user: any) => Promise<{id:number, login:string|null}|null> }} [deps]
 * @returns {Promise<{ id: number, login: string } | null>} רק זהות עם login תקין (הוא נכנס לשאילתות חיפוש)
 */
export async function getViewerGithubIdentity(sessionUser, { resolve = defaultResolve } = {}) {
  if (!sessionUser) return null
  const identity = await resolve(sessionUser)
  if (!identity || typeof identity.login !== 'string' || !GITHUB_LOGIN_RE.test(identity.login)) return null
  return { id: identity.id, login: identity.login }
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
