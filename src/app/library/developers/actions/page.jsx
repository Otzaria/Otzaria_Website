// פעולות באזור המפתחים — כבוי כברירת מחדל: בלי DEVELOPER_HUB_ACTIONS_ENABLED הדף מחזיר 404 (והלשונית לא מוצגת).
// מפתח ומנהל כללי בלבד (התפקיד מה-DB). זה לא שער הרשאה: כל פעולה נבדקת שוב בשרת (/api/developers/actions) —
// תפקיד, חשבון GitHub מקושר והרשאה במאגר, CSRF, ושינוי בידי מישהו אחר.
import { notFound } from 'next/navigation'
import NoAccess from '@/components/admin/list/NoAccess'
import Ltr from '@/components/ui/Ltr'
import Notice from '@/components/ui/Notice'
import ActionConsole from '@/components/developers/ActionConsole'
import { DEVELOPER_ONLY_TEXT } from '@/lib/devhub/sections'
import { devhubDeveloperUser, devhubSession } from '@/lib/devhub/serverContext'
import { resolveDevhubActionEnv } from '@/lib/devhub/actionCredentials'
import { ACTION_IDS } from '@/lib/devhubActions/definitions'
import { actionFlagName, actionsWriteToken, isActionEnabled, isActionsEnabled, isDryRunForced } from '@/lib/devhubActions/flags'
import { ACTION_FORMS } from '@/lib/devhubActions/form'

export default async function DevelopersActionsPage() {
  if (!isActionsEnabled()) notFound()
  const session = await devhubSession()
  if (!(await devhubDeveloperUser(session))) return <NoAccess description={DEVELOPER_ONLY_TEXT} />
  const enabled = ACTION_IDS.filter((id) => isActionEnabled(id))
  const env = await resolveDevhubActionEnv()
  const dryRunOnly = isDryRunForced(env) || !actionsWriteToken(env)
  return (
    <div className="flex flex-col gap-5">
      <Notice tone={dryRunOnly ? 'info' : 'warning'} role={null} title={dryRunOnly ? 'מצב תוכנית בלבד' : 'הפעולות כותבות ל-GitHub'}>
        {dryRunOnly
          ? 'השרת מחזיר רק את התוכנית (מה היה נשלח ל-GitHub) ולא שולח דבר.'
          : 'כל פעולה נכתבת ישירות ל-GitHub (או לרשומת הדיווח באתר), ונרשמת ביומן השרת עם שם המבצע.'}
        {' '}כל הפעולות אפשריות גם ישירות ב-GitHub.
      </Notice>
      <p className="text-body-sm text-on-surface-variant">
        פעולות פעילות: {enabled.length ? enabled.map((id) => ACTION_FORMS[id].label).join(' · ') : 'אין'}.
        פעולה כבויה תחזיר שגיאה מהשרת (מתג <Ltr className="font-mono">{actionFlagName('<id>')}</Ltr>).
      </p>
      <ActionConsole dryRunOnly={dryRunOnly} />
    </div>
  )
}
