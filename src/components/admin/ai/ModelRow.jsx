'use client'

import { useId } from 'react'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import { cardClasses } from '@/components/ui/Card'
import Ltr from '@/components/ui/Ltr'
import Switch from '@/components/ui/Switch'
import { CHECKBOX, FIELD_ERROR, FIELD_LABEL, fieldClasses } from '@/components/ui/fieldStyles'
import { EFFORT_LABELS } from '@/lib/ai/adminFormat'
import MoneyField from './MoneyField'

/**
 * מודל אחד בלשונית "מודלים" (כרטיס — נוח גם בטלפון): הפעלה, ברירת מחדל (רדיו בקבוצה משותפת), רמת מאמץ,
 * שם תצוגה ומחירים למיליון טוקנים. מודל מובנה — אפשר רק להשבית; מותאם — גם להסיר (חוץ מברירת המחדל).
 *
 * @param {{ model: { id: string, label: string, enabled: boolean, effort: string, input: string, output: string, builtin: boolean, description: string },
 *   isDefault: boolean, radioName: string, effortLevels: string[], errors?: { label?: string, input?: string, output?: string },
 *   disabled?: boolean, onChange: (patch: object) => void, onMakeDefault: () => void, onRemove: () => void }} props
 */
export default function ModelRow({ model, isDefault, radioName, effortLevels, errors = {}, disabled = false, onChange, onMakeDefault, onRemove }) {
  const id = useId()
  return (
    <li className={cardClasses({ padding: 'md', className: 'flex flex-col gap-4' })}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-title-md text-on-surface"><Ltr>{model.label || model.id}</Ltr></span>
            {isDefault && <Badge tone="primary">ברירת מחדל</Badge>}
            {!model.builtin && <Badge tone="info">מותאם</Badge>}
            {!model.enabled && <Badge>כבוי</Badge>}
          </span>
          <span className="text-body-sm text-on-surface-variant"><Ltr className="font-mono">{model.id}</Ltr>{model.description ? ` · ${model.description}` : ''}</span>
        </div>
        {!model.builtin && (
          <Button variant="text" size="sm" icon="delete" onClick={onRemove} disabled={disabled || isDefault}
            aria-label={`הסרת המודל ${model.id}`}>הסר</Button>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Switch checked={model.enabled} onChange={(enabled) => onChange({ enabled })} disabled={disabled} label="מופעל"
          description={isDefault && model.enabled ? 'כדי לכבות — בחרו קודם מודל ברירת מחדל אחר.' : 'מודל כבוי לא מופיע בבורר של המשתמשים.'} />
        <label className="flex min-h-(--touch-target) cursor-pointer items-center gap-3 text-body-md text-on-surface has-disabled:cursor-not-allowed has-disabled:opacity-(--button-disabled-opacity)">
          <input type="radio" name={radioName} checked={isDefault} onChange={onMakeDefault} disabled={disabled || !model.enabled} className={CHECKBOX} />
          מודל ברירת המחדל לשיחות חדשות
        </label>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label htmlFor={`${id}-label`} className={FIELD_LABEL}>שם תצוגה</label>
          <input id={`${id}-label`} type="text" value={model.label} onChange={(e) => onChange({ label: e.target.value })} disabled={disabled}
            aria-invalid={errors.label ? true : undefined} aria-describedby={errors.label ? `${id}-label-error` : undefined}
            className={fieldClasses({ invalid: Boolean(errors.label) })} />
          {errors.label && <p id={`${id}-label-error`} role="alert" className={FIELD_ERROR}>{errors.label}</p>}
        </div>
        <div>
          <label htmlFor={`${id}-effort`} className={FIELD_LABEL}>רמת מאמץ (חשיבה)</label>
          <select id={`${id}-effort`} value={model.effort} onChange={(e) => onChange({ effort: e.target.value })} disabled={disabled}
            className={fieldClasses({ kind: 'select' })}>
            {effortLevels.map((lvl) => <option key={lvl} value={lvl}>{EFFORT_LABELS[lvl] || lvl}</option>)}
          </select>
        </div>
        <MoneyField label="מחיר קלט" suffix="/ 1M" value={model.input} onChange={(input) => onChange({ input })} disabled={disabled} error={errors.input} />
        <MoneyField label="מחיר פלט" suffix="/ 1M" value={model.output} onChange={(output) => onChange({ output })} disabled={disabled} error={errors.output} />
      </div>
    </li>
  )
}
