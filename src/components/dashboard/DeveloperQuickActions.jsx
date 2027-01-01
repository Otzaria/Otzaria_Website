'use client'

import Link from 'next/link'
import { hasAppReportsAccess } from '@/lib/roles'

const LINKS = [
  ['/library/developers/hub', 'מרכז העבודה', 'dashboard'],
  ['/library/developers/issues', 'כל האיסויים', 'list_alt'],
  ['/library/developers/prs', 'כל ה-PR', 'merge'],
  ['/library/developers/mine', 'המשימות שלי', 'person'],
  ['/library/developers/account', 'קישור חשבון GitHub', 'link'],
]
export default function DeveloperQuickActions({ user, enabled = process.env.DEVELOPER_HUB_NAV === '1' }) {
  if (!hasAppReportsAccess(user)) return null
  const links = [...(enabled ? LINKS : []), ['/library/admin/app-reports', 'דיווחי תוכנה', 'bug_report']]
  return links.map(([href, label, icon]) => (
    <Link key={href} href={href} className="flex flex-col items-center gap-3 p-6 bg-primary-container rounded-xl hover:bg-primary/20 transition-all">
      <span aria-hidden="true" className="material-symbols-outlined text-4xl text-primary">{icon}</span>
      <span className="font-medium text-on-surface">{label}</span>
    </Link>
  ))
}
