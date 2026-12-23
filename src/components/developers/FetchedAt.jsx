import RelativeTime from '@/components/ui/RelativeTime'
import { ageText, fullDateText } from '@/lib/adminTerms'

const TIME = new Intl.DateTimeFormat('he-IL', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Jerusalem' })
const text = (date) => (ageText(date) === 'היום' ? TIME.format(new Date(date)) : fullDateText(date))

/**
 * "נכון ל-14:05": מתי הנתונים שמוצגים נקראו. היום — השעה (הנתונים מתעדכנים כל דקה, ו"היום" לא אומר אם הם טריים); ביום אחר — התאריך המלא.
 * @param {{ date?: string|null }} props
 */
export default function FetchedAt({ date }) {
  return date ? <span>נכון ל-<RelativeTime date={date} format={text} /></span> : null
}
