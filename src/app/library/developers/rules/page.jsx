// כללי הקצאה אוטומטית — כבוי כברירת מחדל: בלי DEVELOPER_HUB_AUTOMATION_ENABLED + DEVELOPER_HUB_AUTOMATION_RULES הדף מחזיר 404 (והלשונית
// לא מוצגת). מפתח ומנהל כללי בלבד (התפקיד מה-DB). זה לא שער הרשאה: כל פעולה נבדקת שוב בשרת (/api/developers/automation/rules) —
// תפקיד, חשבון מקושר, הרשאה במאגרי הכלל, CSRF וגרסת הכלל.
import { notFound } from 'next/navigation'
import NoAccess from '@/components/admin/list/NoAccess'
import RulesScreen from '@/components/developers/automation/RulesScreen'
import { isAutomationFeatureEnabled } from '@/lib/devhub/automation/flags'
import { DEVELOPER_ONLY_TEXT, devhubPageTitle } from '@/lib/devhub/sections'
import { devhubDeveloperUser, devhubSession } from '@/lib/devhub/serverContext'

export const metadata = { title: devhubPageTitle('rules') }

export default async function DevelopersRulesPage() {
  if (!isAutomationFeatureEnabled('RULES')) notFound()
  const session = await devhubSession()
  if (!(await devhubDeveloperUser(session))) return <NoAccess description={DEVELOPER_ONLY_TEXT} />
  return <RulesScreen />
}
