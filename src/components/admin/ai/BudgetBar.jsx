'use client'

import { useId } from 'react'
import { cardClasses } from '@/components/ui/Card'
import Ltr from '@/components/ui/Ltr'
import Notice from '@/components/ui/Notice'
import ProgressBar from '@/components/ui/ProgressBar'
import { formatUsd } from '@/lib/ai/adminFormat'

/**
 * ההוצאה המשוערת של כל המשתמשים מתחילת החודש מול התקרה החודשית (0 = ללא תקרה). כשהתקרה נוצלה — הצ'אט
 * נחסם לכולם עד תחילת החודש הבא, וזה נאמר במפורש.
 * @param {{ month: { spentUsd: number, budgetUsd: number, exceeded: boolean } }} props
 */
export default function BudgetBar({ month }) {
  const titleId = useId()
  const hasBudget = month.budgetUsd > 0
  const percent = hasBudget ? Math.min(100, Math.round((month.spentUsd / month.budgetUsd) * 100)) : 0
  return (
    <section aria-labelledby={titleId} className={cardClasses({ padding: 'md', className: 'flex flex-col gap-3' })}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={titleId} className="text-title-md text-on-surface">הוצאה החודש (כל המשתמשים)</h2>
        <p className="text-body-md tabular-nums text-on-surface">
          <Ltr>{formatUsd(month.spentUsd)}</Ltr>
          {hasBudget ? <> מתוך <Ltr>{formatUsd(month.budgetUsd)}</Ltr> ({percent}%)</> : ' · ללא תקרה חודשית'}
        </p>
      </div>
      {hasBudget && <ProgressBar value={percent} max={100} size="md" labelledBy={titleId} valueText={`${percent}% מהתקרה החודשית`} />}
      {month.exceeded && (
        <Notice tone="error" title="התקרה החודשית נוצלה">הצ&apos;אט חסום לכל המשתמשים עד תחילת החודש הבא, או עד שתעלו את התקרה בלשונית &quot;כללי&quot;.</Notice>
      )}
      <p className="text-body-sm text-on-surface-variant">הסכומים הם הערכה לפי המחירון. החיוב בפועל — ב-Claude Console.</p>
    </section>
  )
}
