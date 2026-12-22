'use client'

import { useId } from 'react'
import Badge from '@/components/ui/Badge'
import ProgressBar from '@/components/ui/ProgressBar'
import Ltr from '@/components/ui/Ltr'
import { formatResetsIn } from '@/lib/ai/quota'
import { formatUsd, quotaLevel } from '@/lib/ai/adminFormat'

/**
 * פס ניצול של חלון מכסה, כמו במסך /usage של Claude: שם החלון, "45% בשימוש", פס, ומתי מתאפס. למנהל — גם
 * בדולרים ("$0.90 מתוך $2.00"). חלון שלא נפתח — "החלון ייפתח בבקשה הבאה". מכסה מלאה — תג "נוצלה" (לא רק צבע).
 *
 * @param {{ title: string, bar: { percent: number, usedUsd: number, limitUsd: number, resetsAt: string|null },
 *   now: number, compact?: boolean }} props  now — "עכשיו" של הקורא (נקבע בטעינה), כדי שהרינדור יהיה טהור
 */
export default function QuotaBar({ title, bar, now, compact = false }) {
  const labelId = useId()
  const level = quotaLevel(bar.percent)
  const reset = bar.resetsAt ? `מתאפס ${formatResetsIn(bar.resetsAt, now)}` : 'החלון ייפתח בבקשה הבאה'
  return (
    <div className="flex min-w-44 flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <span id={labelId} className={compact ? 'text-label-md text-on-surface-variant' : 'text-label-lg text-on-surface'}>{title}</span>
        <span className="flex items-center gap-1.5 text-label-md tabular-nums text-on-surface">
          {bar.percent}% בשימוש
          {level === 'full' && <Badge tone="error">נוצלה</Badge>}
          {level === 'warn' && <Badge tone="warning">מתקרבת</Badge>}
        </span>
      </div>
      <ProgressBar value={bar.percent} max={100} size="md" labelledBy={labelId} valueText={`${bar.percent}% בשימוש, ${formatUsd(bar.usedUsd)} מתוך ${formatUsd(bar.limitUsd)}`} />
      <div className="flex flex-wrap justify-between gap-x-3 text-body-sm text-on-surface-variant">
        <span><Ltr>{formatUsd(bar.usedUsd)}</Ltr> מתוך <Ltr>{formatUsd(bar.limitUsd)}</Ltr></span>
        <span suppressHydrationWarning>{reset}</span>
      </div>
    </div>
  )
}
