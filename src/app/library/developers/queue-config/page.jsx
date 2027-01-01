// מסך תורי האחריות (routing-queues.json) — מאחורי אותו מתג כמו כללי ההקצאה (DEVELOPER_HUB_AUTOMATION_ENABLED + DEVELOPER_HUB_AUTOMATION_RULES),
// אחרת 404. מפתחים מכינים טיוטה; מנהל כללי יכול לשמור תצורה עם בקרת גרסאות.
import { loadQueueConfig } from '@/lib/devhub/automation/queueStore'
import { getAutomationStore } from '@/lib/devhub/automation/serverStore'
import { isAdmin } from '@/lib/roles'
import { notFound } from 'next/navigation'
import NoAccess from '@/components/admin/list/NoAccess'
import QueueConfigScreen from '@/components/developers/automation/QueueConfigScreen'
import catalog from '@/data/developers/catalog.json'
import routingQueues from '@/data/developers/routing-queues.json'
import activity from '@/data/developers/contributor-activity.json'
import { isAutomationFeatureEnabled } from '@/lib/devhub/automation/flags'
import { catalogLoginSet, validateQueuesDraft } from '@/lib/devhub/automation/queueConfig'
import { DEVELOPER_ONLY_TEXT, devhubPageTitle } from '@/lib/devhub/sections'
import { devhubDeveloperUser, devhubSession } from '@/lib/devhub/serverContext'

export const metadata = { title: devhubPageTitle('queue-config') }

export default async function DevelopersQueueConfigPage() {
  if (!isAutomationFeatureEnabled('RULES')) notFound()
  const session = await devhubSession()
  const user = await devhubDeveloperUser(session)
  if (!user) return <NoAccess description={DEVELOPER_ONLY_TEXT} />
  let config
  let available = true
  try { config = await loadQueueConfig(getAutomationStore(), routingQueues) }
  catch { config = validateQueuesDraft(routingQueues); available = false }
  const candidates = Object.fromEntries(catalog.repos.map((r) => [r.repo.toLowerCase(), [...(r.maintainersUnconfirmed || [])]]))
  for (const r of activity.repos) {
    const key = r.repo.toLowerCase()
    candidates[key] = [...new Set([...(candidates[key] || []), ...r.people.map((person) => person.login)])]
  }
  return <QueueConfigScreen suggested={routingQueues} candidates={candidates} current={config.queues} fileProblems={config.problems} catalogLogins={[...catalogLoginSet(catalog.repos)]} canSave={available && isAdmin(user)} version={config.version ?? null} storageUnavailable={!available} />
}
