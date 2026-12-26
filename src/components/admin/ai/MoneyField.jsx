'use client'

import { useId } from 'react'
import { FIELD_ERROR, FIELD_HINT, FIELD_LABEL, fieldClasses } from '@/components/ui/fieldStyles'

/**
 * שדה סכום בדולרים (או מחיר למיליון טוקנים) בטפסי מסך ה-AI: תווית גלויה, "$" בתחילת השדה (משמאל — המספר LTR),
 * הסבר ושגיאה מחוברים ב-aria-describedby. הערך הוא טקסט (הבדיקה — parseMoneyInput אצל הקורא), כדי ש"ריק" יישאר
 * אפשרי (ברירת מחדל) ושהקלדה באמצע ("2.") לא תתפרש מיד.
 *
 * @param {{ label: string, value: string, onChange: (text: string) => void, hint?: import('react').ReactNode,
 *   error?: string, placeholder?: string, disabled?: boolean, suffix?: string, className?: string }} props
 */
export default function MoneyField({ label, value, onChange, hint, error, placeholder, disabled = false, suffix, className }) {
  const id = useId()
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined
  return (
    <div className={className}>
      <label htmlFor={id} className={FIELD_LABEL}>{label}</label>
      <div className="relative" dir="ltr">
        <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 start-4 flex items-center text-body-md text-on-surface-variant">$</span>
        <input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={value}
          placeholder={placeholder}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={fieldClasses({ invalid: Boolean(error), withIcon: true, trailing: Boolean(suffix), className: 'tabular-nums' })}
        />
        {suffix && <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 end-4 flex items-center text-body-sm text-on-surface-variant">{suffix}</span>}
      </div>
      {hint && <p id={hintId} className={FIELD_HINT}>{hint}</p>}
      {error && <p id={errorId} role="alert" className={FIELD_ERROR}>{error}</p>}
    </div>
  )
}
