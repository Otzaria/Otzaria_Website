/**
 * הזהות ב-GitHub של הצופה באזור המפתחים — מתאם דק אחד, כדי שהתלות תהיה במקום אחד.
 *
 * מקור האמת יהיה getGithubIdentity(user) מ-src/lib/githubLink.js, שמגיע ב-PR "קישור אופציונלי לחשבון
 * GitHub" (ענף feat/github-account-link, #324). עד שהוא ימוזג אין באתר קישור חשבונות, ולכן כאן
 * מוחזר תמיד null — והאזור מתנהג כמו לצופה בלי חשבון מקושר:
 *   - "המשימות שלי" / "ה-PR שלי" מציגים הסבר שהקישור עוד לא זמין (בלי נתונים);
 *   - מאגרים פרטיים לא מוצגים (visibility.js).
 *
 * אחרי מיזוג #324 — להחליף את defaultResolve בזה (ולמחוק את ההערה):
 *   import connectDB from '../db.js'
 *   import User from '../../models/User.js'
 *   import { getGithubIdentity } from '../githubLink.js'
 *   async function defaultResolve(sessionUser) {
 *     if (!sessionUser?.id) return null
 *     await connectDB()
 *     return getGithubIdentity(await User.findById(sessionUser.id).select('githubId githubLogin').lean())
 *   }
 * ולהעביר את GITHUB_IDENTITY_AVAILABLE ל-true.
 */
import { GITHUB_LOGIN_RE } from './visibility.js'

export const GITHUB_IDENTITY_AVAILABLE = false

async function defaultResolve() {
  return null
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
