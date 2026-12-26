// מסך תורי האחריות (routing-queues.json) — מאחורי אותו מתג כמו כללי ההקצאה (DEVELOPER_HUB_AUTOMATION_ENABLED + DEVELOPER_HUB_AUTOMATION_RULES),
// אחרת 404. מפתח ומנהל כללי בלבד. קריאה בלבד: אין כאן שמירה, אין כתיבה ל-GitHub ואין קריאה לרשת; הקובץ נשאר בריפו.
import { notFound } from 'next/navigation'
import NoAccess from '@/components/admin/list/NoAccess'
import QueueConfigScreen from '@/components/developers/automation/QueueConfigScreen'
import catalog from '@/data/developers/catalog.json'
import routingQueues from '@/data/developers/routing-queues.json'
import { isAutomationFeatureEnabled } from '@/lib/devhub/automation/flags'
import { catalogLoginSet, validateQueuesDraft } from '@/lib/devhub/automation/queueConfig'
import { DEVELOPER_ONLY_TEXT } from '@/lib/devhub/sections'
import { devhubDeveloperUser, devhubSession } from '@/lib/devhub/serverContext'

export default async function DevelopersQueueConfigPage() {
  if (!isAutomationFeatureEnabled('RULES')) notFound()
  const session = await devhubSession()
  if (!(await devhubDeveloperUser(session))) return <NoAccess description={DEVELOPER_ONLY_TEXT} />
  const { queues, problems } = validateQueuesDraft(routingQueues)
  return <QueueConfigScreen current={queues} fileProblems={problems} catalogLogins={[...catalogLoginSet(catalog.repos)]} />
}
