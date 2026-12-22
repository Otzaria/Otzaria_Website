'use client'

import { useMemo } from 'react'
import SelectMenu from '@/components/ui/SelectMenu'

export { useModels } from './useModels'

/**
 * בורר מודל קומפקטי לסרגל התחתון של תיבת הכתיבה: טקסט שקט עם חץ (SelectMenu quiet), וברשימה — שם
 * המודל ותיאור קצר מתחתיו. בלי מודלים — לא מוצג (השרת יבחר את ברירת המחדל).
 *
 * @param {{ value: string|null, onChange: (id: string) => void, models: { id: string, label: string, description?: string }[],
 *   disabled?: boolean, className?: string }} props
 */
export default function ModelPicker({ value, onChange, models, disabled = false, className }) {
  const options = useMemo(
    () => (models || []).map((m) => ({ value: m.id, label: m.label || m.id, description: m.description || undefined })),
    [models]
  )
  if (options.length === 0) return null
  return (
    <SelectMenu
      label="מודל"
      title="בחירת מודל"
      variant="quiet"
      options={options}
      value={value}
      onChange={onChange}
      searchable={false}
      placeholder="בחירת מודל"
      disabled={disabled}
      className={className}
      textClassName="max-w-[12rem]"
    />
  )
}
