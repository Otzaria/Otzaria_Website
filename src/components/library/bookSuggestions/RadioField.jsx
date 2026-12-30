import { cx } from '@/components/ui/cx'
import { FIELD_LABEL, fieldErrorId } from '@/components/ui/fieldStyles'
import { FieldError, RequiredMark } from '@/components/plugins/form/FormField'

/**
 * שאלת חובה עם בחירה אחת, בלי בחירה מראש (כך שאי אפשר לשלוח תשובה שהמשתמש לא נתן). id — של האפשרות הראשונה,
 * כדי שאפשר יהיה להעביר אליה את הפוקוס.
 * @param {{ id: string, label: import('react').ReactNode, options: readonly { value: string, label: string }[], value: string,
 *   onChange: (value: string) => void, error?: string, disabled?: boolean }} props
 */
export default function RadioField({ id, label, options, value, onChange, error, disabled = false }) {
  return (
    <fieldset
      role="radiogroup"
      disabled={disabled}
      aria-required="true"
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? fieldErrorId(id) : undefined}
      className="min-w-0"
    >
      <legend className={FIELD_LABEL}>{label}<RequiredMark /></legend>
      <div className="flex flex-col">
        {options.map((option, index) => (
          <label key={option.value} className={cx('flex min-h-11 items-center gap-3 text-body-md text-on-surface', disabled ? 'cursor-not-allowed' : 'cursor-pointer')}>
            <input
              id={index === 0 ? id : undefined}
              type="radio"
              name={id}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
              className="size-5 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            />
            <span className="min-w-0">{option.label}</span>
          </label>
        ))}
      </div>
      {error && <FieldError id={id}>{error}</FieldError>}
    </fieldset>
  )
}
