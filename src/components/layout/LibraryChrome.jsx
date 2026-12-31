'use client'

import { usePathname } from 'next/navigation'
import { isFullScreenAppPath } from '@/lib/editorRoute'

/**
 * המעטפת של דפי /library: תוכן + פוטר. במסכים שממלאים את החלון (עורך העמוד, צ'אט ה-AI —
 * isFullScreenAppPath) — בלי פוטר ובלי עוטף min-h-screen: המסך ממלא את החלון (h-dvh) בעצמו, והדף
 * לא נגלל. data-editor-route (השם נשמר מהעורך) מכבה את גלילת הדף ואת מקום פס הגלילה הקבוע (scrollbar-gutter) — ראו base.css.
 *
 * footer מגיע מה-layout (רכיב שרת) כ-prop, כדי שהפוטר עצמו יישאר רכיב שרת.
 */
export default function LibraryChrome({ children, footer }) {
  const pathname = usePathname()
  if (isFullScreenAppPath(pathname)) {
    return <div data-editor-route="" className="h-dvh overflow-hidden">{children}</div>
  }
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <div className="flex-1">
        {children}
      </div>

      {footer}
    </div>
  )
}
