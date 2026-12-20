'use client'

import { usePathname } from 'next/navigation'
import Header from '@/components/layout/Header'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import { libraryLoadingHasHeader } from '@/lib/editorRoute'

/**
 * fallback מיידי למעברים בתוך הספרייה.
 *
 * בלי loading.jsx, מעבר למסלול שנרנדר בשרת משאיר את הדף הקודם על המסך עד
 * שהתשובה חוזרת — ברשת איטית זה נראה כאילו הלחיצה לא נרשמה.
 *
 * הכותרת נשארת על המסך בזמן הטעינה (כל דף בספרייה מצייר אותה בעצמו, ולכן כאן היא חסרה
 * והייתה נעלמת וחוזרת בכל מעבר). בעורכים במסך מלא ובמסכי ההתחברות — בלי כותרת, כמו בדף עצמו.
 */
export default function LibraryLoading() {
  const pathname = usePathname()
  if (!libraryLoadingHasHeader(pathname)) {
    return (
      <main id="main-content" className="flex h-dvh items-center justify-center bg-background" aria-busy="true">
        <LoadingSpinner message="טוען..." size="lg" />
      </main>
    )
  }
  return (
    <>
      <Header />
      <main id="main-content" className="flex min-h-[calc(100dvh-4rem)] items-center justify-center bg-background" aria-busy="true">
        <LoadingSpinner message="טוען..." size="lg" />
      </main>
    </>
  )
}
