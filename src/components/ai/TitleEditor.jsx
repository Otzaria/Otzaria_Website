'use client'

import { useEffect, useRef, useState } from 'react'
import Button from '@/components/ui/Button'
import { cx } from '@/components/ui/cx'
import { FOCUS_RING } from '@/components/ui/focusRing'

export const TITLE_MAX = 120

/**
 * כותרת שיחה שאפשר לשנות במקום (כל משתמש מורשה). לחיצה על הכותרת / על העיפרון → שדה; Enter שומר,
 * Esc מבטל, יציאה מהשדה שומרת. 1–120 תווים. editing/onEditingChange — כדי שגם תפריט הכותרת יוכל לפתוח עריכה.
 *
 * @param {{ title: string, onRename: (title: string) => Promise<{ ok: boolean, error?: string|null }>,
 *   editing: boolean, onEditingChange: (editing: boolean) => void }} props
 */
export default function TitleEditor({ title, onRename, editing, onEditingChange }) {
  const [draft, setDraft] = useState(title)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const inputRef = useRef(null)
  const doneRef = useRef(false)

  useEffect(() => {
    if (!editing) return
    doneRef.current = false
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [editing])

  const start = () => {
    setDraft(title)
    setError(null)
    onEditingChange(true)
  }

  const finish = async (save) => {
    if (doneRef.current) return
    const next = draft.trim()
    if (!save || next === title) {
      doneRef.current = true
      onEditingChange(false)
      return
    }
    if (!next || next.length > TITLE_MAX) {
      setError(next ? `עד ${TITLE_MAX} תווים` : 'הכותרת לא יכולה להיות ריקה')
      return
    }
    doneRef.current = true
    setSaving(true)
    const r = await onRename(next)
    setSaving(false)
    if (r.ok) {
      onEditingChange(false)
    } else {
      doneRef.current = false
      setError(r.error || 'שינוי השם נכשל')
    }
  }

  if (!editing) {
    return (
      <div className="flex min-w-0 items-center gap-1">
        <h1 className="min-w-0">
          <button
            type="button"
            onClick={start}
            title={`${title} — לחיצה לשינוי השם`}
            className={cx('block max-w-full truncate rounded-control px-1 text-start text-title-md text-on-surface hover:bg-surface-container-high', FOCUS_RING)}
          >
            <span dir="auto">{title}</span>
            <span className="sr-only"> (שינוי שם)</span>
          </button>
        </h1>
      </div>
    )
  }

  return (
    <form
      className="flex min-w-0 flex-1 items-center gap-1"
      onSubmit={(e) => {
        e.preventDefault()
        finish(true)
      }}
    >
      <label htmlFor="ai-title-input" className="sr-only">כותרת השיחה</label>
      <input
        id="ai-title-input"
        ref={inputRef}
        dir="auto"
        value={draft}
        maxLength={TITLE_MAX + 20}
        disabled={saving}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? 'ai-title-error' : undefined}
        onChange={(e) => {
          setDraft(e.target.value)
          setError(null)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            finish(false)
          }
        }}
        onBlur={(e) => {
          // מעבר לכפתורי הטופס עצמו — לא שמירה כפולה
          if (e.currentTarget.form?.contains(/** @type {Node} */ (e.relatedTarget))) return
          finish(true)
        }}
        className={cx('min-w-0 flex-1 rounded-control border border-outline-variant bg-surface px-2 py-1 text-title-md text-on-surface', FOCUS_RING)}
      />
      <Button type="submit" variant="text" size="sm" icon="check" iconOnly aria-label="שמירת השם" loading={saving} />
      <Button type="button" variant="text" size="sm" icon="close" iconOnly aria-label="ביטול" onClick={() => finish(false)} disabled={saving} />
      {error && (
        <span id="ai-title-error" role="alert" className="text-label-sm text-error">
          {error}
        </span>
      )}
    </form>
  )
}
