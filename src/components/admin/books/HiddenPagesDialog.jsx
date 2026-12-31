'use client'

import { useId, useState } from 'react'
import Button from '@/components/ui/Button'
import Dialog from '@/components/ui/Dialog'
import { formatHiddenRanges, hiddenPagesCount } from '@/lib/hiddenPages'
import HiddenPagesField, { hiddenPagesFieldState } from './HiddenPagesField'

/**
 * "הסתרת חלק מהעמודים" — הספר נשאר גלוי, והעמודים שנבחרו מוצגים רק למנהלים. שדה ריק = הכל מוצג.
 * "שמור" מושבת כשאין שינוי; כשל מהשרת — בתוך החלון. בזמן שמירה אי אפשר לסגור.
 *
 * @param {{ book: any, onSave: (book: any, ranges: { from: number, to: number }[]) => Promise<void>, onClose: () => void }} props
 */
export default function HiddenPagesDialog({ book, onSave, onClose }) {
  const initial = formatHiddenRanges(book.hiddenPageRanges)
  const [text, setText] = useState(initial)
  const [saving, setSaving] = useState(false)
  const [serverError, setServerError] = useState('')
  const id = useId()
  const state = hiddenPagesFieldState(text, book.totalPages)
  const changed = !state.ok || formatHiddenRanges(state.ranges) !== initial

  const save = async () => {
    if (!state.ok || !changed || saving) return
    setSaving(true)
    setServerError('')
    try {
      await onSave(book, state.ranges)
      onClose()
    } catch (e) {
      setServerError(e?.message || 'לא הצלחנו לשמור את השינויים.')
      setSaving(false)
    }
  }

  const count = state.ok ? hiddenPagesCount(state.ranges, book.totalPages) : 0

  return (
    <Dialog
      title="הסתרת חלק מהעמודים"
      subtitle={book.name}
      onClose={onClose}
      dismissible={!saving}
      footer={(
        <>
          <Button variant="text" size="sm" onClick={onClose} disabled={saving}>ביטול</Button>
          <Button variant="filled" size="sm" onClick={save} loading={saving} disabled={!state.ok || !changed}>{saving ? 'שומר…' : 'שמור'}</Button>
        </>
      )}
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); save() }}>
        <HiddenPagesField
          id={id}
          value={text}
          onChange={(v) => { setText(v); setServerError('') }}
          disabled={saving}
          error={state.ok ? serverError : state.error}
          hint={count
            ? `${count} מתוך ${book.totalPages} עמודים יוסתרו. רק מנהלים יראו אותם.`
            : 'ריק = כל העמודים מוצגים.'}
          autoFocus
        />
        {book.isHidden && (
          <p className="text-body-sm text-on-surface-variant">הספר כולו מוסתר כרגע. ההסתרה החלקית תחול כשתציג אותו.</p>
        )}
        <p className="text-body-sm text-on-surface-variant">עמוד מוסתר שמתנדב מחזיק בטיפול לא ייפתח לו, וישוחרר אוטומטית כמו כל עמוד שלא נערך.</p>
      </form>
    </Dialog>
  )
}
