/**
 * ההקשר של דף באזור המפתחים שקורא מ-GitHub (צד שרת בלבד): ה-session, הלקוח המשותף, זהות ה-GitHub של
 * הצופה (identity.js — null עד מיזוג #324) ובודק ההרשאה למאגרים (visibility.js).
 * configured:false — אין GITHUB_DEVHUB_TOKEN; הדף מציג "לא מוגדר" ולא פונה ל-GitHub.
 */
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import { getDevhubGithubConfig } from './flags.js'
import { getDevhubGithub } from './github.js'
import { getViewerGithubIdentity } from './identity.js'
import { createRepoAccess } from './visibility.js'

export async function devhubGithubContext() {
  const session = await getServerSession(authOptions)
  const config = getDevhubGithubConfig()
  const github = getDevhubGithub(config)
  if (!github) return { configured: false, session, config }
  const identity = await getViewerGithubIdentity(session?.user)
  return {
    configured: true,
    session,
    config,
    github,
    identity,
    access: createRepoAccess({ github, org: config.org, login: identity?.login ?? null }),
  }
}
