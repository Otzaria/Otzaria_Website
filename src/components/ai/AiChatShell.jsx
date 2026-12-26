'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import Header from '@/components/layout/Header'
import { useDialogA11y } from '@/components/ui/useDialogA11y'
import AiChatProvider, { useAiStore } from './AiChatProvider'
import { AiSidebarContext } from './AiSidebarContext'
import ConversationSidebar from './ConversationSidebar'

const SIDEBAR_KEY = 'ai-chat:sidebar'
const LIST_REFRESH_MS = 30_000

/**
 * המעטפת של צ'אט ה-AI (ב-layout של /library/ai): כותרת האתר, ומתחתיה — סרגל השיחות ואזור השיחה,
 * בגובה החלון כולו (LibraryChrome נותן h-dvh בלי פוטר — isFullScreenAppPath). הגלילה רק בתוך האזורים.
 * במחשב (md ומעלה) הסרגל הוא עמודה שאפשר להסתיר; בטלפון — מגירה מעל המסך.
 *
 * @param {{ viewerName: string, children: import('react').ReactNode }} props
 */
export default function AiChatShell({ viewerName, children }) {
  return (
    <AiChatProvider viewerName={viewerName}>
      <ShellLayout>{children}</ShellLayout>
    </AiChatProvider>
  )
}

function ShellLayout({ children }) {
  const pathname = usePathname()
  const [desktopOpen, setDesktopOpen] = useState(true)
  const [mobileOpen, setMobileOpen] = useState(false)
  // המגירה נסגרת בכל מעבר דף (בחירת שיחה / שיחה חדשה)
  const [navPath, setNavPath] = useState(pathname)
  if (navPath !== pathname) {
    setNavPath(pathname)
    if (mobileOpen) setMobileOpen(false)
  }

  // הבחירה במחשב נשמרת בדפדפן (נקראת אחרי הטעינה, כדי שה-HTML מהשרת יהיה זהה)
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage לא קיים ברינדור השרת
      if (window.localStorage.getItem(SIDEBAR_KEY) === 'closed') setDesktopOpen(false)
    } catch {
      /* אין אחסון */
    }
  }, [])

  // קובץ שנגרר ושוחרר מחוץ לתיבת הכתיבה — הדפדפן היה פותח אותו במקום הצ'אט (ומאבד את השיחה)
  useEffect(() => {
    const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files')
    const guard = (e) => {
      if (hasFiles(e) && !e.defaultPrevented) e.preventDefault()
    }
    window.addEventListener('dragover', guard)
    window.addEventListener('drop', guard)
    return () => {
      window.removeEventListener('dragover', guard)
      window.removeEventListener('drop', guard)
    }
  }, [])

  const toggleDesktop = useCallback(() => {
    setDesktopOpen((open) => {
      try {
        window.localStorage.setItem(SIDEBAR_KEY, open ? 'closed' : 'open')
      } catch {
        /* אין אחסון */
      }
      return !open
    })
  }, [])

  const sidebar = useMemo(
    () => ({ desktopOpen, toggleDesktop, mobileOpen, openMobile: () => setMobileOpen(true), closeMobile: () => setMobileOpen(false) }),
    [desktopOpen, toggleDesktop, mobileOpen],
  )

  return (
    <AiSidebarContext.Provider value={sidebar}>
      <ListRefresher />
      <div className="flex h-full flex-col bg-background">
        <Header />
        <div className="relative flex min-h-0 flex-1">
          {desktopOpen && (
            <nav aria-labelledby="ai-sidebar-heading" className="hidden w-72 shrink-0 border-e border-outline-variant md:block">
              <ConversationSidebar headingId="ai-sidebar-heading" onCollapse={toggleDesktop} />
            </nav>
          )}
          {mobileOpen && <MobileDrawer onClose={() => setMobileOpen(false)} />}
          <main id="main-content" className="flex min-w-0 flex-1 flex-col">
            {children}
          </main>
        </div>
      </div>
    </AiSidebarContext.Provider>
  )
}

/** מגירת השיחות בטלפון: דיאלוג מודאלי מצד ההתחלה (ימין ב-RTL), פוקוס לכוד, Esc ורקע סוגרים */
function MobileDrawer({ onClose }) {
  const panelRef = useRef(null)
  useDialogA11y(panelRef, onClose)
  return (
    <div className="fixed inset-0 z-(--z-overlay) md:hidden">
      <button type="button" tabIndex={-1} aria-hidden="true" className="absolute inset-0 bg-scrim/40" onClick={onClose} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-drawer-heading"
        className="absolute inset-y-0 start-0 flex w-[min(20rem,85vw)] flex-col shadow-sheet pb-[env(safe-area-inset-bottom)]"
      >
        <ConversationSidebar headingId="ai-drawer-heading" onNavigate={onClose} onCollapse={onClose} collapseLabel="סגירת רשימת השיחות" />
      </div>
    </div>
  )
}

/** טעינת הרשימה בכניסה, ורענון שקט כל חצי דקה (כשהלשונית גלויה) ובחזרה ללשונית */
function ListRefresher() {
  const store = useAiStore()
  useEffect(() => {
    const list = store.getList()
    if (!list.loaded && !list.loading) store.loadList('')
    // ניסיון כניסה אחד; כשל נשאר מוצג עם כפתור ניסיון חוזר והרענון התקופתי, בלי לולאת בקשות מיידית.
  }, [store])
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') store.refreshList()
    }
    const timer = setInterval(refresh, LIST_REFRESH_MS)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [store])
  return null
}
