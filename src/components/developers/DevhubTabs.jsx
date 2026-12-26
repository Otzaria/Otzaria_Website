'use client'

import { usePathname } from 'next/navigation'
import TabLinks from '@/components/ui/TabLinks'
import { activeSectionId } from '@/lib/devhub/sections'

/**
 * הלשוניות של אזור המפתחים. הרשימה כבר מסוננת לפי הצופה בשרת (devhubTabs ב-layout);
 * כאן רק נקבעת הלשונית הפעילה לפי הכתובת.
 * @param {{ tabs: {id:string, href:string, label:string, shortLabel?:string, icon?:string}[], className?: string }} props
 */
export default function DevhubTabs({ tabs, className }) {
  const pathname = usePathname()
  return <TabLinks label="אזור המפתחים" items={tabs} activeId={activeSectionId(pathname, tabs)} className={className} wrap />
}
