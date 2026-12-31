'use client'

import Button from '@/components/ui/Button'
import { useAiSidebar } from './AiSidebarContext'

/**
 * כפתור פתיחת סרגל השיחות בראש המסך: בטלפון — תמיד (פותח מגירה); במחשב — רק כשהסרגל מוסתר.
 * העטיפה ב-span: מחלקות התצוגה (hidden / md:block) על העוטף, כדי שלא יתנגשו ב-inline-flex של הכפתור.
 */
export default function SidebarToggleButton() {
  const { desktopOpen, toggleDesktop, openMobile } = useAiSidebar()
  return (
    <>
      <span className="md:hidden">
        <Button variant="text" size="sm" icon="menu" iconOnly aria-label="רשימת השיחות" onClick={openMobile} />
      </span>
      {!desktopOpen && (
        <span className="hidden md:block">
          <Button variant="text" size="sm" icon="menu" iconOnly aria-label="הצגת רשימת השיחות" aria-expanded={false} onClick={toggleDesktop} />
        </span>
      )}
    </>
  )
}
