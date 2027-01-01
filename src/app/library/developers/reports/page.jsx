import { redirect } from 'next/navigation'
import NoAccess from '@/components/admin/list/NoAccess'
import { devhubDeveloperUser, devhubSession } from '@/lib/devhub/serverContext'
import { DEVELOPER_ONLY_TEXT, devhubPageTitle } from '@/lib/devhub/sections'

export const metadata = { title: devhubPageTitle('reports') }

export default async function DeveloperReportsPage() {
  if (!(await devhubDeveloperUser(await devhubSession()))) return <NoAccess description={DEVELOPER_ONLY_TEXT} />
  // The existing reports database and authorization stay the source of truth.
  redirect('/library/admin/app-reports')
}
