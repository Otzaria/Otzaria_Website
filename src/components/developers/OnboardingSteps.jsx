import Link from 'next/link'
import Card from '@/components/ui/Card'
import { cx } from '@/components/ui/cx'
import { FOCUS_RING } from '@/components/ui/focusRing'
import ExternalLink from './ExternalLink'

/**
 * מסלול ההצטרפות למפתחים חדשים: שלבים ממוספרים, פקודות (משמאל לימין) וקישורים פנימיים.
 * Server Component — תוכן סטטי מ-src/data/developers/onboarding.json.
 * @param {{ steps: {id:string, title:string, body:string[], commands?:string[], links?:{label:string, href:string}[]}[] }} props
 */
export default function OnboardingSteps({ steps }) {
  return (
    <>
      <h2 className="sr-only">שלבי ההצטרפות</h2>
      <ol className="flex flex-col gap-4">
      {steps.map((s, i) => (
        <Card as="li" key={s.id} id={`step-${s.id}`} tone="raised" padding="md" className="flex gap-4">
          <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-label-lg text-on-primary">
            {i + 1}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <h3 className="text-title-md text-on-surface">
              <span className="sr-only">שלב {i + 1}: </span>{s.title}
            </h3>
            {s.body.map((p, k) => <p key={k} className="text-body-md text-on-surface">{p}</p>)}
            {/* בלוק הפקודות גולל לרוחב במסך צר — לכן נגיש מהמקלדת (tabIndex) ועם שם */}
            {s.commands?.length > 0 && (
              <pre dir="ltr" tabIndex={0} role="region" aria-label={`פקודות: ${s.title}`} className={cx('scrollbar-thin overflow-x-auto rounded-(--radius-control) bg-surface-container-highest px-4 py-3 text-left font-mono text-body-sm text-on-surface', FOCUS_RING)}>
                <code>{s.commands.join('\n')}</code>
              </pre>
            )}
            {s.links?.length > 0 && (
              <p className="flex flex-wrap gap-x-4 gap-y-1 text-body-sm">
                {s.links.map((l) => l.href.startsWith('https://') ? (
                  <ExternalLink key={l.href} href={l.href}>{l.label}</ExternalLink>
                ) : (
                  <Link key={l.href} href={l.href} prefetch={false} className={cx('inline-flex min-h-[24px] items-center rounded text-primary underline-offset-2 hover:underline', FOCUS_RING)}>
                    {l.label}
                  </Link>
                ))}
              </p>
            )}
          </div>
        </Card>
      ))}
    </ol>
    </>
  )
}
