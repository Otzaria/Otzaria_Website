import Card from '@/components/ui/Card'
import AppIcon from '@/components/ui/AppIcon'
import Notice from '@/components/ui/Notice'
import FetchedAt from '@/components/developers/FetchedAt'
import { groupDevhubSections } from '@/lib/devhub/sections'

const ICONS = { untriaged: 'inbox', free: 'volunteer_activism', review: 'rate_review', 'failing-ci': 'error', conflicts: 'sync_problem', 'awaiting-me': 'person' }

/**
 * דף הבית של מרכז העבודה (§22): תמונת מצב אמיתית (buildOverview) וקישורים לאותם מסכים שכבר קיימים. כל אריח הוא קישור אחד,
 * עם שם נגיש מלא ("ממתינים לסיווג: 12. איסויים פתוחים שטרם סווגו"). המשמעות לעולם לא בצבע בלבד: המספר כתוב, ו"לא זמין" נכתב במילים.
 * הרווחים בין השורות אינם נראים (flex), אבל בלעדיהם הטקסט הגלוי נצמד ("סיווג12") ואינו כלול בשם הנגיש (WCAG 2.5.3).
 * מספר שאינו ניתן לחישוב (count=null) לא מוצג כ-0.
 * @param {{ overview: { metrics: { id:string, label:string, count:number|null, href:string, hint:string, note?:string }[], partial: boolean },
 *   sections: { id:string, href:string, label:string, icon?:string }[], reasons?: { code:string, he:string }[], fetchedAt?: string }} props
 */
export default function HubOverview({ overview, sections, reasons = [], fetchedAt }) {
  return (
    <div className="flex flex-col gap-6">
      {overview.partial && (
        <Notice tone="warning" role="alert" title="הנתונים חלקיים">
          <p>חלק מהמאגרים לא נטענו במלואם, ולכן המספרים למטה עשויים להיות נמוכים מהמצב האמיתי.</p>
          {reasons.length > 0 && <ul className="mt-1 list-disc ps-5">{reasons.map((r) => <li key={r.code}>{r.he}</li>)}</ul>}
        </Notice>
      )}
      <section aria-label="תמונת מצב" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-title-lg text-on-surface">תמונת מצב</h2>
          {fetchedAt && <p className="text-label-md text-on-surface-variant"><FetchedAt date={fetchedAt} /></p>}
        </div>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {overview.metrics.map((m) => {
            const unavailable = m.count == null
            return (
              <li key={m.id}>
                <Card href={m.href} padding="md" tone="raised" className="flex h-full flex-col gap-1"
                  aria-label={`${m.label}: ${unavailable ? 'לא זמין' : m.count}. ${m.hint}${m.note ? `. ${m.note}` : ''}`}>
                  <span className="flex items-center gap-2 text-title-sm text-on-surface"><AppIcon name={ICONS[m.id] || 'info'} className="text-icon-lg" aria-hidden="true" />{m.label}</span>{' '}
                  <span className="text-headline-md text-on-surface" aria-hidden="true">{unavailable ? 'לא זמין' : m.count}</span>{' '}
                  <span className="text-body-sm text-on-surface-variant" aria-hidden="true">{m.hint}</span>{' '}
                  {m.note && <span className="text-label-md text-on-surface-variant" aria-hidden="true">{m.note}</span>}
                </Card>
              </li>
            )
          })}
        </ul>
      </section>
      <section aria-label="מעבר למסכים" className="flex flex-col gap-3">
        <h2 className="text-title-lg text-on-surface">מעבר למסכים</h2>
        {groupDevhubSections(sections).map((group) => <div key={group.id} className="flex flex-col gap-2"><h3 className="text-title-sm">{group.label}</h3><ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {group.children.map((s) => (
            <li key={s.id}>
              <Card href={s.href} padding="sm" className="flex items-center gap-2 text-body-md text-on-surface"><AppIcon name={s.icon || 'arrow_back'} className="text-icon-lg" aria-hidden="true" />{s.label}</Card>
            </li>
          ))}
        </ul></div>)}
      </section>
    </div>
  )
}
