'use client'

import Image from 'next/image'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { LIBRARY_NAV_LINKS } from '@/lib/navigation-constants'
import { FOCUS_RING } from '@/components/ui/focusRing'
import { cx } from '@/components/ui/cx'
import { useDisclosureMenu } from '@/hooks/useDisclosureMenu'
import { useUnreadAdminMessages } from '@/hooks/useUnreadAdminMessages'
import AccountActions from './AccountActions'
import LibraryMobileMenu, { LibraryMenuButton } from './LibraryMobileMenu'

/**
 * כותרת הספרייה (/library/**).
 * adminMenu — בעמודי הניהול בלבד (AdminShell): כפתור "ניהול" שפותח את מגירת הניהול, בשורה העליונה
 * ליד כפתור התפריט של האתר — במקום שורה משלו מעל כותרת העמוד. מתחת ל-xl (שם סרגל הניהול מוסתר)
 * שורת הניווט של הספרייה מתקפלת לתפריט (ולא רק מתחת ל-md): ליד שני הכפתורים אין לה מקום.
 */
export default function Header({ adminMenu = null }) {
  const { data: session, status } = useSession()
  const pathname = usePathname()
  const menu = useDisclosureMenu(pathname)

  // מונה ההודעות שלא נקראו (למנהלים בלבד) — אותו hook כמו בכותרת חנות התוספים
  const unreadCount = useUnreadAdminMessages(session?.user)
  const collapseAt = adminMenu ? 'xl' : 'md'

  // הרקע מגיע מ-glass-strong (--color-background ב-95%, effects.css) — טוקן סמנטי שמתחלף בערכה
  // הכהה. ה-bg-white/80 שהיה כאן לא חל בפועל (glass-strong גובר עליו), ולכן הוסר בלי שינוי חזותי.
  return (
    <header className="sticky top-0 z-(--z-sticky) w-full glass-strong border-b border-neutral-200 backdrop-blur-md">
      <div className="mx-auto flex h-16 w-full max-w-[1800px] items-center justify-between px-2 sm:px-3 md:px-4 xl:px-8">
        {/* קישור הלוגו מופיע בכל דף ואינו מצדיק prefetch */}
        <Link href="/library" prefetch={false} className={`flex items-center gap-2 lg:gap-3 rounded-lg hover:opacity-80 transition-opacity ${FOCUS_RING}`}>
          <Image src="/logo.webp" alt="" width={32} height={32} />
          <span className="text-lg xl:text-xl font-bold text-foreground font-frank">ספריית אוצריא</span>
        </Link>

        <nav aria-label="ניווט הספרייה" className={cx('hidden items-center gap-3 lg:gap-4 xl:gap-6', adminMenu ? 'xl:flex' : 'md:flex')}>
          {/* prefetch={false}: תשעה קישורי ניווט שמופיעים בכל דף בספרייה. ברירת
              המחדל של Next הורידה את ה-RSC ואת חבילות ה-JavaScript של כולם מיד. */}
          {LIBRARY_NAV_LINKS.map(link => (
            <Link
              key={link.href}
              href={link.href}
              prefetch={false}
              aria-current={pathname === link.href ? 'page' : undefined}
              className={`rounded text-foreground hover:text-primary transition-colors font-medium ${FOCUS_RING}`}
            >
              {link.label}
            </Link>
          ))}

          <AccountActions session={session} status={status} unreadMessages={unreadCount} />
        </nav>

        {adminMenu ? (
          <div className="flex items-center gap-1 xl:hidden">
            {adminMenu}
            <LibraryMenuButton isOpen={menu.isOpen} buttonProps={menu.buttonProps} collapseAt={collapseAt} />
          </div>
        ) : (
          <div className="md:hidden"><LibraryMenuButton isOpen={menu.isOpen} buttonProps={menu.buttonProps} /></div>
        )}
      </div>

      <LibraryMobileMenu
        isOpen={menu.isOpen}
        panelProps={menu.panelProps}
        pathname={pathname}
        session={session}
        status={status}
        unreadMessages={unreadCount}
        onNavigate={menu.close}
        collapseAt={collapseAt}
      />
    </header>
  )
}
