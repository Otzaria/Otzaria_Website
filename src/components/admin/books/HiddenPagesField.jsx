'use client'

import { FIELD_ERROR, FIELD_HINT, FIELD_LABEL, fieldClasses } from '@/components/ui/fieldStyles'
import { parseHiddenPagesInput } from '@/lib/hiddenPages'

/** פענוח הקלט של השדה. total לא ידוע (בהעלאה, לפני ספירת העמודים) — השרת בודק את הגבול */
export function hiddenPagesFieldState(text, total) {
  return parseHiddenPagesInput(text, { total: total > 0 ? total : undefined })
}

/**
 * שדה "עמודים להסתרה" — מספרים וטווחים ("1-5, 8"). משותף להוספת ספר ולחלון ההסתרה החלקית.
 *
 * @param {{ id: string, value: string, onChange: (value: string) => void, disabled?: boolean, error?: string, hint?: string,
 *   autoFocus?: boolean }} props
 */
export default function HiddenPagesField({ id, value, onChange, disabled = false, error, hint, autoFocus = false }) {
  const messageId = `${id}-message`
  return (
    <div>
      <label htmlFor={id} className={FIELD_LABEL}>עמודים להסתרה</label>
      <input
        id={id}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        placeholder="למשל 1-5, 8, 20-30"
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={messageId}
        className={fieldClasses({ invalid: Boolean(error) })}
        autoFocus={autoFocus}
      />
      {error
        ? <p id={messageId} role="alert" className={FIELD_ERROR}>{error}</p>
        : <p id={messageId} className={FIELD_HINT}>{hint}</p>}
    </div>
  )
}
