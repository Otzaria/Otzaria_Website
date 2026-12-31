'use client'

import { useId, useState } from 'react'
import Button from '@/components/ui/Button'
import { cardClasses } from '@/components/ui/Card'
import { FIELD_ERROR, FIELD_HINT, FIELD_LABEL, fieldClasses } from '@/components/ui/fieldStyles'
import MoneyField from './MoneyField'

const EMPTY = { id: '', label: '', input: '', output: '' }

/**
 * הוספת מודל שאינו במחירון המובנה (למשל מודל חדש שיצא): מזהה מדויק כמו ב-API, שם תצוגה ומחירים — חובה,
 * כדי שהמכסות והסטטיסטיקה יחושבו נכון. onAdd מחזיר שגיאות לשדות, או null כשנוסף (ואז הטופס מתרוקן).
 * @param {{ onAdd: (form: typeof EMPTY) => Record<string, string> | null, disabled?: boolean }} props
 */
export default function AddModelForm({ onAdd, disabled = false }) {
  const id = useId()
  const [form, setForm] = useState(EMPTY)
  const [errors, setErrors] = useState({})
  const set = (key) => (value) => { setForm((f) => ({ ...f, [key]: value })); setErrors((e) => ({ ...e, [key]: undefined })) }

  const submit = () => {
    const result = onAdd(form)
    if (result) setErrors(result)
    else {
      setForm(EMPTY)
      setErrors({})
    }
  }

  return (
    <section aria-labelledby={`${id}-title`} className={cardClasses({ tone: 'tonal', padding: 'md', className: 'flex flex-col gap-4' })}>
      <div>
        <h2 id={`${id}-title`} className="text-title-md text-on-surface">הוספת מודל</h2>
        <p className={FIELD_HINT}>המודל נוסף לרשימה ונשמר בלחיצה על &quot;שמור שינויים&quot;. המחירים בדולר למיליון טוקנים, לפי המחירון של Anthropic.</p>
      </div>
      <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(e) => { e.preventDefault(); submit() }}>
        <div>
          <label htmlFor={`${id}-model`} className={FIELD_LABEL}>מזהה המודל</label>
          <input id={`${id}-model`} type="text" dir="ltr" value={form.id} onChange={(e) => set('id')(e.target.value)} disabled={disabled}
            placeholder="claude-…" autoComplete="off" spellCheck={false}
            aria-invalid={errors.id ? true : undefined} aria-describedby={errors.id ? `${id}-model-error` : undefined}
            className={fieldClasses({ invalid: Boolean(errors.id), className: 'font-mono' })} />
          {errors.id && <p id={`${id}-model-error`} role="alert" className={FIELD_ERROR}>{errors.id}</p>}
        </div>
        <div>
          <label htmlFor={`${id}-label`} className={FIELD_LABEL}>שם תצוגה (לא חובה)</label>
          <input id={`${id}-label`} type="text" value={form.label} onChange={(e) => set('label')(e.target.value)} disabled={disabled}
            aria-invalid={errors.label ? true : undefined} aria-describedby={errors.label ? `${id}-label-error` : undefined}
            className={fieldClasses({ invalid: Boolean(errors.label) })} />
          {errors.label && <p id={`${id}-label-error`} role="alert" className={FIELD_ERROR}>{errors.label}</p>}
        </div>
        <MoneyField label="מחיר קלט" suffix="/ 1M" value={form.input} onChange={set('input')} disabled={disabled} error={errors.input} />
        <MoneyField label="מחיר פלט" suffix="/ 1M" value={form.output} onChange={set('output')} disabled={disabled} error={errors.output} />
        <div className="sm:col-span-2 lg:col-span-4">
          <Button type="submit" variant="tonal" size="sm" icon="add" disabled={disabled}>הוסף לרשימה</Button>
        </div>
      </form>
    </section>
  )
}
