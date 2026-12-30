// כל ה-PR בארגון, ממוינים וניתנים לסינון, רק במאגרים שהצופה רשאי לראות. הלוגיקה ב-src/lib/devhub/hub, המסך ב-components/developers/hub.
import HubPage from '@/components/developers/hub/HubPage'
import { toSearchParams } from '@/lib/devhub/hub/loader'
import { devhubPageTitle } from '@/lib/devhub/sections'

export const metadata = { title: devhubPageTitle('prs') }

export default async function DevelopersPrsPage({ searchParams }) {
  return <HubPage kind="prs" searchParams={toSearchParams(await searchParams)} />
}
