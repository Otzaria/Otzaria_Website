'use client'

import { usePathname } from 'next/navigation'
import TabLinks from '@/components/ui/TabLinks'
import { activeSectionId, groupDevhubSections } from '@/lib/devhub/sections'

export default function DevhubTabs({ tabs, className }) {
  const pathname = usePathname()
  const activeId = activeSectionId(pathname, tabs)
  const groups = groupDevhubSections(tabs)
  const selected = groups.find((g) => g.children.some((t) => t.id === activeId)) || groups[0]
  if (!selected) return null
  // The group link opens its first page; its children contain only the
  // relevant screens. The actual page is marked in the second row.
  return (
    <div className={className}>
      <TabLinks label="קטגוריות אזור המפתחים" items={groups} activeId={selected.id} currentType="location" wrap />
      <TabLinks label={`מסכים: ${selected.label}`} items={selected.children} activeId={activeId} className="mt-2" wrap />
    </div>
  )
}
