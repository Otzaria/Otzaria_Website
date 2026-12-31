import { cardClasses } from '@/components/ui/Card'
import Ltr from '@/components/ui/Ltr'
import { formatNumber } from '@/lib/adminTerms'
import { formatTokens, formatUsd } from '@/lib/ai/adminFormat'

/**
 * כרטיסי הסיכום של התקופה: עלות משוערת, שיחות, הודעות, משתמשים פעילים, קריאות ל-API וטוקנים.
 * רשימת הגדרות (dl) — כל ערך עם השם שלו לקורא המסך.
 * @param {{ totals: { costUsd: number, conversations: number, messages: number, activeUsers: number, calls: number,
 *   inputTokens: number, outputTokens: number, cacheReadTokens: number, webSearches: number } }} props
 */
export default function StatCards({ totals }) {
  const items = [
    { key: 'cost', label: 'עלות משוערת', value: <Ltr>{formatUsd(totals.costUsd)}</Ltr> },
    { key: 'conversations', label: 'שיחות חדשות', value: formatNumber(totals.conversations) },
    { key: 'messages', label: 'הודעות שנשלחו', value: formatNumber(totals.messages) },
    { key: 'users', label: 'משתמשים פעילים', value: formatNumber(totals.activeUsers) },
    { key: 'calls', label: 'קריאות ל-API', value: formatNumber(totals.calls), hint: totals.webSearches ? `${formatNumber(totals.webSearches)} חיפושים ברשת` : null },
    {
      key: 'tokens',
      label: 'טוקנים (קלט / פלט)',
      value: <Ltr>{`${formatTokens(totals.inputTokens + totals.cacheReadTokens)} / ${formatTokens(totals.outputTokens)}`}</Ltr>,
      hint: totals.cacheReadTokens ? `${formatTokens(totals.cacheReadTokens)} מתוך הקלט מהמטמון` : null,
    },
  ]
  return (
    <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      {items.map((item) => (
        <div key={item.key} className={cardClasses({ padding: 'sm', className: 'flex flex-col gap-1' })}>
          <dt className="text-label-md text-on-surface-variant">{item.label}</dt>
          <dd className="text-headline-sm tabular-nums text-on-surface">{item.value}</dd>
          {item.hint && <dd className="text-body-sm text-on-surface-variant">{item.hint}</dd>}
        </div>
      ))}
    </dl>
  )
}
