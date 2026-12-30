// מילון התוויות והמונחים (src/data/developers/glossary.json). ?q= — חיפוש התחלתי (קישור ממסלול ההצטרפות).
import Notice from '@/components/ui/Notice'
import Glossary from '@/components/developers/Glossary'
import glossary from '@/data/developers/glossary.json'
import { devhubPageTitle } from '@/lib/devhub/sections'

export const metadata = { title: devhubPageTitle('glossary') }

export default async function DevelopersGlossaryPage({ searchParams }) {
  const sp = await searchParams
  const q = typeof sp?.q === 'string' ? sp.q.slice(0, 100) : ''
  return (
    <div className="flex flex-col gap-5">
      <Notice tone="info" title="השמות בעברית הם הצעה לתצוגה">
        ב-GitHub מופיע תמיד השם המקורי. אין לשנות שם של תווית שאוטומציה תלויה בה.
      </Notice>
      <Glossary key={q} terms={glossary.terms} initialQuery={q} />
    </div>
  )
}
