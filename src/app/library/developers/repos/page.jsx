// קטלוג המאגרים — מאגרים ציבוריים בלבד מקובץ סטטי (src/data/developers/catalog.json).
// השמות והתיאורים בעברית הם הצעה מסקר הארגון, והמתחזקים משוערים — שניהם מסומנים כך בממשק.
import Notice from '@/components/ui/Notice'
import RepoCatalog from '@/components/developers/RepoCatalog'
import catalog from '@/data/developers/catalog.json'

export default function DevelopersReposPage() {
  return (
    <div className="flex flex-col gap-5">
      <Notice tone="info" title="שמות ותיאורים מוצעים">
        השמות והתיאורים בעברית הם הצעה שטרם אושרה בידי המתחזקים, ורשימת המתחזקים משוערת (לפי מי שמיזג לאחרונה) ולא מאושרת.
        מוצגים מאגרים ציבוריים בלבד.
      </Notice>
      <RepoCatalog repos={catalog.repos} />
    </div>
  )
}
