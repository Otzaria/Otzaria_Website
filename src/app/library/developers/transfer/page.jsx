// כלי ההעברה, השכפול והאימות — כבוי כברירת מחדל: בלי DEVELOPER_HUB_TRANSFER_ENABLED (ובנוסף DEVELOPER_HUB_ENABLED) הדף מחזיר 404 והלשונית
// לא מוצגת. מפתח ומנהל כללי בלבד (התפקיד מה-DB). זה לא שער הרשאה: כל פעולה נבדקת שוב בשרת (/api/developers/transfer) —
// תפקיד, חשבון מקושר, הרשאה במאגרים, CSRF, ושער העברה קשיח.
import { notFound } from 'next/navigation'
import NoAccess from '@/components/admin/list/NoAccess'
import TransferScreen from '@/components/developers/transfer/TransferScreen'
import { isTransferDryRun, isTransferEnabled, isTransferFeatureEnabled } from '@/lib/devhub/transfer/flags'
import { DEVELOPER_ONLY_TEXT } from '@/lib/devhub/sections'
import { devhubDeveloperUser, devhubSession } from '@/lib/devhub/serverContext'
import { resolveDevhubActionEnv } from '@/lib/devhub/actionCredentials'
import { actionsWriteToken, isActionEnabled, isActionsEnabled } from '@/lib/devhubActions/flags'

export default async function DevelopersTransferPage() {
  if (!isTransferEnabled()) notFound()
  const session = await devhubSession()
  if (!(await devhubDeveloperUser(session))) return <NoAccess description={DEVELOPER_ONLY_TEXT} />
  const env = await resolveDevhubActionEnv()
  return (
    <section aria-labelledby="transfer-tools-title" className="flex flex-col gap-4">
      <h2 id="transfer-tools-title" className="text-headline-sm text-on-surface">העברה, שכפול ואימות</h2>
      <TransferScreen cloneEnabled={isTransferFeatureEnabled('CLONE')} splitEnabled={isTransferFeatureEnabled('SPLIT')} dryRun={isTransferDryRun(env) || !actionsWriteToken(env)} actionsEnabled={isActionsEnabled() && isActionEnabled('approve-transfer')} />
    </section>
  )
}
