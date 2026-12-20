'use client'

import { useId, useState } from 'react'
import Button from '@/components/ui/Button'
import Ltr from '@/components/ui/Ltr'
import { FIELD_HINT, FIELD_LABEL_COMPACT, fieldA11yProps, fieldHintId, fieldClasses } from '@/components/ui/fieldStyles'

/**
 * "הוחלף בתוסף אחר" במגירת התוסף (תצוגת "בחנות"). כשמפתח מעביר תוסף למזהה חדש (למשל לתוסף שירות)
 * נוצרת רשומה חדשה בחנות, והישנה ממשיכה להציע התקנה של הגרסה הישנה. כאן מסמנים את הישנה כמוחלפת:
 * היא יוצאת מהקטלוג, דף התוסף מפנה לחדשה, ובדיקת העדכונים באוצריא מקבלת את פרטי המחליף.
 *
 * @param {{ plugin: any, busy: boolean, onSave: (plugin: any, successor: string | null) => Promise<boolean> }} props
 */
export default function PluginSuccessorSection({ plugin, busy, onSave }) {
  const headingId = useId()
  const inputId = useId()
  const [value, setValue] = useState('')
  const current = plugin.supersededBy ? String(plugin.supersededBy) : null

  const submit = async (event) => {
    event.preventDefault()
    if (!value.trim()) return
    if (await onSave(plugin, value.trim())) setValue('')
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h3 id={headingId} className="text-title-sm text-on-surface">הוחלף בתוסף אחר</h3>
      {current ? (
        <div className="flex flex-col gap-3 rounded-(--radius-control) bg-warning-container px-4 py-3 text-body-sm text-on-warning-container">
          <p>
            הרשומה הזו מסומנת כמוחלפת בתוסף <Ltr>{current}</Ltr>. היא אינה מופיעה בקטלוג, ודף התוסף מפנה לתוסף החדש במקום להציע התקנה.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="tonal" size="sm" icon="open_in_new" href={`/plugins/${current}`}>פתח את התוסף החדש</Button>
            <Button variant="text" size="sm" icon="undo" onClick={() => onSave(plugin, null)} disabled={busy}>בטל את הסימון</Button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-2">
          <label htmlFor={inputId} className={FIELD_LABEL_COMPACT}>התוסף החדש (מזהה או קישור לדף שלו בחנות)</label>
          <div className="flex flex-wrap gap-2">
            <input
              dir="ltr"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              placeholder="https://otzaria.org/plugins/…"
              className={fieldClasses({ className: 'min-w-0 flex-1' })}
              {...fieldA11yProps(inputId, { hint: true })}
            />
            <Button type="submit" variant="outlined" size="sm" icon="upgrade" disabled={busy || !value.trim()}>סמן כמוחלף</Button>
          </div>
          <p id={fieldHintId(inputId)} className={FIELD_HINT}>
            למקרה שהמפתח פרסם את התוסף מחדש ברשומה נפרדת (מזהה אחר ב-manifest). בדיקת העדכונים של אוצריא תחזיר למי שהתקין את הישן הפניה לחדש.
          </p>
        </form>
      )}
    </section>
  )
}
