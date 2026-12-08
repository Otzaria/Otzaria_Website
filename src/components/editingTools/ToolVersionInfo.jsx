import Loader from '@/components/ui/Loader'
import { formatHebrewDate } from '@/lib/hebrewDate'
import { formatToolVersion } from '@/lib/editingToolReleases'

/**
 * שורת "גרסה X · יצאה ב־<תאריך עברי>" מתחת לתיאור של כלי בדף "כלי עריכה".
 * כשאין מידע (GitHub לא זמין, או שהכלי עוד לא נבנה) — לא מוצג כלום, וההורדה עובדת כרגיל.
 * בא מיד אחרי פסקת התיאור (mb-6): המרווח השלילי (mt-4 במינוס) מקרב את השורה לתיאור, וכשהיא לא מוצגת
 * הריווח נשאר כמו שהיה.
 *
 * @param {{ info?: { version?: string | null, publishedAt?: string | null } | null, loading?: boolean }} props
 */
export default function ToolVersionInfo({ info, loading = false }) {
  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-on-surface/60 -mt-4 mb-6">
        <Loader size="inline" decorative />
        <span>טוען מידע על הגרסה...</span>
      </div>
    )
  }

  const version = formatToolVersion(info?.version)
  if (!version) return null
  const date = info?.publishedAt ? formatHebrewDate(info.publishedAt) : null

  return (
    <div className="flex items-center gap-2 text-sm text-on-surface/60 -mt-4 mb-6">
      <span className="material-symbols-outlined text-base" aria-hidden="true">info</span>
      <span>
        גרסה {version}
        {date && <> · יצאה ב־<time dateTime={info.publishedAt}>{date}</time></>}
      </span>
    </div>
  )
}
