import OtzariaSoftwareHeader from '@/components/layout/OtzariaSoftwareHeader'
import LoadingSpinner from '@/components/ui/LoadingSpinner'

// fallback מיידי למעבר בין המדריכים (חלקם נשלפים מהוויקי בזמן הבקשה). הכותרת נשארת על המסך
// גם בזמן הטעינה — בלעדיה היא נעלמה וחזרה בכל מעבר, והדף "קפץ".
export default function DocsLoading() {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <OtzariaSoftwareHeader />
      <main id="main-content" className="flex flex-1 items-center justify-center" aria-busy="true">
        <LoadingSpinner message="טוען מדריך..." size="lg" />
      </main>
    </div>
  )
}
