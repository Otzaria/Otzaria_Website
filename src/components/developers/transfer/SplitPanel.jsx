'use client'

import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import Notice from '@/components/ui/Notice'
import BlockersAndWarnings from './BlockersAndWarnings'

const CHILD_STATUS = {
  attached: { label: 'נוצרה ומצורפת', tone: 'success' }, created_not_attached: { label: 'נוצרה, עוד לא מצורפת', tone: 'warning' },
  failed: { label: 'נכשלה', tone: 'error' }, unknown: { label: 'לא ידוע — נדרשת בדיקה', tone: 'warning' }, pending: { label: 'ממתינה', tone: 'neutral' },
}

/**
 * פיצול issue: תצוגה מקדימה (split.buildSplitPlan), התקדמות כוללת (computeSplitProgress) ותוצאת ביצוע חלקי (execution.children).
 * "המשך" שולח את אותה בקשה: מה שכבר נוצר לא נוצר שוב. סגירת האב חסומה כל עוד יש משימות משנה פתוחות (parentClose).
 * @param {{ plan: object, digest?: string, progress?: {total:number, completed:number, percent:number}, parentClose?: {allowed:boolean, he:string},
 *   execution?: { result?: string, children: {key:string, status:string, number?:number|null, url?:string|null}[] }|null,
 *   onExecute?: (a:{digest?:string}) => void, busy?: boolean }} props
 */
export default function SplitPanel({ plan, digest, progress, parentClose, execution = null, onExecute, busy = false }) {
  const status = Object.fromEntries((execution?.children || []).map((c) => [c.key, c]))
  const partial = execution?.result === 'partial'
  return (
    <Card as="section" tone="raised" padding="md" className="flex flex-col gap-3" aria-label="פיצול issue">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-title-md text-on-surface">פיצול {plan.parent.repo}#{plan.parent.number}</h3>
        <Badge tone={plan.ok ? 'success' : 'error'}>{plan.ok ? 'אפשר לפצל' : 'חסום'}</Badge>
      </div>
      <p className="text-body-sm text-on-surface-variant">האב נשאר פתוח עד שכל משימות המשנה נסגרות. משימות המשנה מצורפות כ-Sub-issues של GitHub.</p>
      <ul className="flex flex-col gap-2">
        {plan.order.map((k) => {
          const c = plan.children.find((x) => x.key === k)
          const s = status[k]
          return (
            <li key={k} className="flex flex-col gap-1 rounded-(--radius-control) bg-surface-container px-3 py-2 text-body-sm">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="text-on-surface">{c.title}</strong>
                <span className="text-on-surface-variant" dir="ltr">{c.repo}</span>
                {s && <Badge tone={CHILD_STATUS[s.status]?.tone}>{CHILD_STATUS[s.status]?.label}</Badge>}
                {s?.url && <a className="text-primary underline" href={s.url} target="_blank" rel="noreferrer">#{s.number}</a>}
              </div>
              <span className="text-on-surface-variant">מטפלים: {c.assignees.join(', ') || 'אין'} | גרסת יעד: {c.milestone?.title || 'לא נקבעה'}{c.dependsOn.length ? ` | חסומה על ידי: ${c.dependsOn.join(', ')}` : ''}</span>
            </li>
          )
        })}
      </ul>
      {progress && <p role="status" className="text-body-sm text-on-surface">התקדמות כוללת: {progress.completed} מתוך {progress.total} ({progress.percent}%)</p>}
      {parentClose && <Notice tone={parentClose.allowed ? 'info' : 'warning'}>{parentClose.he}</Notice>}
      <BlockersAndWarnings blockers={plan.blockers} warnings={plan.warnings} />
      {partial && <Notice tone="warning" role="alert" title="הפיצול בוצע בחלקו">חלק מהמשימות נוצרו וחלק לא. אפשר להמשיך: ההמשך משלים רק את החסר ולא יוצר שוב משימות שכבר נוצרו.</Notice>}
      {onExecute && <div><Button size="sm" variant="filled" loading={busy} disabled={!plan.ok || busy} onClick={() => onExecute({ digest })}>{partial ? 'המשך פיצול' : 'בצעו פיצול'}</Button></div>}
    </Card>
  )
}
