'use client'

import { useId } from 'react'
import { cardClasses } from '@/components/ui/Card'
import { barHeights, formatUsd, seriesLabel } from '@/lib/ai/adminFormat'

/**
 * תרשים עמודות פשוט של העלות המשוערת לאורך התקופה (יום / חודש). העמודות עצמן — חזותיות בלבד (aria-hidden),
 * והנתונים לקורא המסך בטבלה מוסתרת. כל עמודה עם title (ריחוף): התאריך, העלות ומספר הקריאות.
 * עמודה של יום בלי שימוש — קו בסיס דק, כדי שהרצף ייראה.
 *
 * @param {{ series: { date: string, costUsd: number, calls: number }[], granularity: 'day'|'month' }} props
 */
export default function DailyChart({ series, granularity }) {
  const titleId = useId()
  const heights = barHeights(series.map((d) => d.costUsd))
  const max = Math.max(0, ...series.map((d) => d.costUsd))
  // תוויות מתחת לעמודות: לכל היותר ~10, כדי שלא יתנגשו
  const every = Math.max(1, Math.ceil(series.length / 10))
  const unit = granularity === 'month' ? 'חודש' : 'יום'
  return (
    <section aria-labelledby={titleId} className={cardClasses({ padding: 'md', className: 'flex flex-col gap-3' })}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={titleId} className="text-title-md text-on-surface">עלות משוערת לפי {unit}</h2>
        {max > 0 && <p className="text-body-sm tabular-nums text-on-surface-variant">הגבוה ביותר: <bdi dir="ltr">{formatUsd(max)}</bdi></p>}
      </div>
      {series.length === 0 ? (
        <p className="text-body-sm text-on-surface-variant">אין עדיין שימוש להציג.</p>
      ) : (
        <>
          <div aria-hidden="true" className="flex h-40 items-end gap-0.5 border-b border-outline-variant" dir="ltr">
            {series.map((d, i) => (
              <div key={d.date} className="flex h-full min-w-0 flex-1 items-end" title={`${seriesLabel(d.date)} · ${formatUsd(d.costUsd)} · ${d.calls} קריאות`}>
                <div className={heights[i] > 0 ? 'w-full rounded-t-(--radius-xs) bg-primary' : 'h-px w-full bg-outline-variant'} style={heights[i] > 0 ? { height: `${heights[i]}%` } : undefined} />
              </div>
            ))}
          </div>
          <div aria-hidden="true" className="flex gap-0.5 text-label-sm tabular-nums text-on-surface-variant" dir="ltr">
            {series.map((d, i) => (
              <span key={d.date} className="min-w-0 flex-1 truncate text-center">{i % every === 0 ? seriesLabel(d.date) : ''}</span>
            ))}
          </div>
          <table className="sr-only">
            <caption>עלות משוערת וקריאות לפי {unit}</caption>
            <thead><tr><th scope="col">{unit}</th><th scope="col">עלות</th><th scope="col">קריאות</th></tr></thead>
            <tbody>
              {series.map((d) => (
                <tr key={d.date}><th scope="row">{seriesLabel(d.date)}</th><td>{formatUsd(d.costUsd)}</td><td>{d.calls}</td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  )
}
