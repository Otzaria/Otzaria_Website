// כל האיסויים בארגון, ממוינים וניתנים לסינון, רק במאגרים שהצופה רשאי לראות. הלוגיקה ב-src/lib/devhub/hub, המסך ב-components/developers/hub.
import HubPage from '@/components/developers/hub/HubPage'
import { toSearchParams } from '@/lib/devhub/hub/loader'
import { devhubPageTitle } from '@/lib/devhub/sections'

export const metadata = { title: devhubPageTitle('issues') }

export default async function DevelopersIssuesPage({ searchParams }) {
  return <HubPage kind="issues" searchParams={toSearchParams(await searchParams)} />
}
