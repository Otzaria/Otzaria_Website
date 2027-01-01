/**
 * ההקשר של דף באזור המפתחים שקורא מ-GitHub (צד שרת בלבד): ה-session, הלקוח המשותף, זהות ה-GitHub של
 * הצופה (identity.js — null עד מיזוג #324) ובודק ההרשאה למאגרים (visibility.js).
 * configured:false — אין GITHUB_DEVHUB_TOKEN; הדף מציג "לא מוגדר" ולא פונה ל-GitHub.
 */
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import connectDB from '@/lib/db'
import User from '@/models/User'
import { hasAppReportsAccess } from '@/lib/roles'
import { getDevhubReadConfig } from './readConfig.js'
import { getDevhubGithub } from './github.js'
import { getViewerGithubIdentity } from './identity.js'
import { createRepoAccess } from './visibility.js'

export function devhubSession() {
  return getServerSession(authOptions)
}

/**
 * לתורים הפנימיים (מפתח או מנהל כללי, hasAppReportsAccess): התפקיד נטען מה-DB ולא מה-JWT — כמו בנתיבי
 * הניהול של דיווחי התוכנה (app-reports/route-auth.js), כדי שהסרת תפקיד תחול מיד. null = אין הרשאה.
 */
export async function devhubDeveloperUser(session) {
  if (!session?.user?.id) return null
  await connectDB()
  const user = await User.findById(session.user.id).select('role roles').lean()
  return user && hasAppReportsAccess(user) ? user : null
}

export async function devhubGithubContext() {
  const session = await getServerSession(authOptions)
  const config = getDevhubReadConfig()
  const github = getDevhubGithub(config)
  if (!github) return { configured: false, session, config }
  const identity = await getViewerGithubIdentity(session?.user, { github })
  return {
    configured: true,
    session,
    config,
    github,
    identity,
    access: createRepoAccess({ github, org: config.org, login: config.publicOnly ? null : identity?.login ?? null }),
  }
}
