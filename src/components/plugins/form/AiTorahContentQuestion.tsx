import { cx } from '@/components/ui/cx'
import { CHECKBOX } from '@/components/ui/fieldStyles'
import { AI_TORAH_CONTENT_QUESTION } from '@/lib/pluginSections'
import { FieldError, RequiredMark } from './FormField'

const OPTIONS = [
  { value: true, label: 'כן' },
  { value: false, label: 'לא' }
] as const

/**
 * שאלת החובה בטופסי ההעלאה והעריכה: האם התוסף כולל תוכן תורני שנכתב בבינה מלאכותית.
 * value=null — טרם נענתה (בהעלאה חדשה אין ברירת מחדל: המפתח בוחר במפורש).
 * תוסף שלא אומת ושהתשובה בו "כן" — מסומן בנקודה אדומה בחנות ובאוצריא.
 */
export default function AiTorahContentQuestion({ id, value, onChange, error }: {
  id: string
  value: boolean | null
  onChange: (value: boolean) => void
  error?: string | null
}) {
  const hintId = `${id}-hint`
  return (
    <fieldset
      id={id}
      tabIndex={-1}
      aria-describedby={[hintId, error && `${id}-error`].filter(Boolean).join(' ')}
      className="outline-none"
    >
      <legend className="mb-2 block text-label-lg text-on-surface">
        {AI_TORAH_CONTENT_QUESTION}
        <RequiredMark />
      </legend>
      <p id={hintId} className="mb-3 text-body-sm text-on-surface-variant">
        תוסף כזה שלא אומת בידי צוות אוצריא מסומן בחנות ובאוצריא בנקודה אדומה.
      </p>
      <div className="flex flex-wrap gap-2">
        {OPTIONS.map((option) => (
          <label
            key={String(option.value)}
            className={cx(
              'flex min-h-(--touch-target) min-w-28 cursor-pointer items-center gap-3 rounded-(--radius-control) border bg-(--field-bg) px-4 py-2 text-body-md text-on-surface hover:bg-surface-selected',
              error ? 'border-error' : 'border-outline-variant'
            )}
          >
            <input
              type="radio"
              name={id}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
              required
              className={CHECKBOX}
            />
            {option.label}
          </label>
        ))}
      </div>
      {error && <FieldError id={id}>{error}</FieldError>}
    </fieldset>
  )
}
