import Header from '@/components/layout/Header'
import OfflineWorkspace from '@/components/offlineWorkspace/OfflineWorkspace'

export const metadata = {
  title: 'מרכז העבודה המקומי | ספריית אוצריא',
  robots: { index: false, follow: false },
}

// מסלול סטטי: גובר על /library/books/[path] (אין ספר בשם הזה). ה-Service Worker
// (public/library/books/offline-worker.js) מגיש את המעטפת שלו גם בלי רשת.
export default function OfflineWorkspacePage() {
  return (
    <>
      <Header />
      <OfflineWorkspace />
    </>
  )
}
