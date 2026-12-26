'use client'

import { memo, useEffect, useId, useRef, useState } from 'react'
import Button from '@/components/ui/Button'
import CopyButton from '@/components/ui/CopyButton'
import { cx } from '@/components/ui/cx'
import { FOCUS_RING } from '@/components/ui/focusRing'
import { fullDateText } from '@/lib/adminTerms'
import { AttachmentList } from './AttachmentChips'
import MessageForks from './MessageForks'
import { messageTimeText } from './timeFormat'

/**
 * הודעת משתמש: שם השולח (שיחות משותפות — כמה אנשים כותבים באותה שיחה), הטקסט, הקבצים, ופעולות —
 * העתקה, עריכה (= הסתעפות חדשה עם הנוסח המתוקן; השיחה המקורית נשמרת) והסתעפות מכאן.
 * pending — הודעה שנשלחה ועוד לא אושרה בשרת (מוצגת מיד, בלי פעולות).
 *
 * @param {{ message: any, pending?: boolean, forks?: any[], onFork?: () => void, forking?: boolean,
 *   onEdit?: (text: string) => Promise<{ ok: boolean, error?: string|null }>, editDisabledReason?: string|null }} props
 */
function UserMessage({ message: m, pending = false, forks, onFork, forking, onEdit, editDisabledReason }) {
  const [editing, setEditing] = useState(false)
  const time = messageTimeText(m.createdAt)
  return (
    <article aria-label={`הודעה של ${m.userName || 'משתמש'}`} className="group flex flex-col items-end gap-1">
      <p className="flex items-center gap-1.5 text-label-sm text-on-surface-variant">
        <span dir="auto" className="font-medium text-on-surface">{m.userName || 'משתמש'}</span>
        {pending ? (
          <span>· נשלחת…</span>
        ) : (
          time && (
            <>
              <span aria-hidden="true">·</span>
              <time dateTime={new Date(m.createdAt).toISOString()} title={fullDateText(m.createdAt)} suppressHydrationWarning>
                {time}
              </time>
            </>
          )
        )}
      </p>

      {editing ? (
        <EditBox
          initial={m.text || ''}
          hadAttachments={(m.attachments || []).length > 0}
          onCancel={() => setEditing(false)}
          onSubmit={async (text) => {
            const r = await onEdit(text)
            if (r.ok) setEditing(false)
            return r
          }}
        />
      ) : (
        <div className={cx('max-w-[85%] rounded-card bg-surface-container-high px-4 py-2.5 text-body-md text-on-surface', pending && 'opacity-70')}>
          {m.text && (
            <p dir="auto" className="whitespace-pre-wrap break-words">
              {m.text}
            </p>
          )}
          {(m.attachments || []).length > 0 && <AttachmentList attachments={m.attachments} className={m.text ? 'mt-2' : undefined} />}
        </div>
      )}

      {!pending && !editing && (
        <div className="flex items-center gap-1 opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
          {m.text && <CopyButton text={m.text} label="העתקת ההודעה" copiedLabel="ההודעה הועתקה" />}
          {onEdit && (
            <Button
              variant="text"
              size="sm"
              icon="edit"
              iconOnly
              aria-label={editDisabledReason ? `עריכה (${editDisabledReason})` : 'עריכה בהסתעפות חדשה'}
              softDisabled={Boolean(editDisabledReason)}
              onClick={() => setEditing(true)}
            />
          )}
          {onFork && <Button variant="text" size="sm" icon="fork_right" iconOnly aria-label="הסתעפות מכאן" loading={forking} onClick={onFork} />}
        </div>
      )}
      <MessageForks forks={forks} />
    </article>
  )
}

function EditBox({ initial, hadAttachments, onCancel, onSubmit }) {
  const [text, setText] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const ref = useRef(null)
  const noteId = useId()

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])

  // גובה שגדל עם הטקסט (עד גבול, ואז גלילה)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 320)}px`
  }, [text])

  const submit = async () => {
    const next = text.trim()
    if (!next || busy) return
    setBusy(true)
    setError(null)
    const r = await onSubmit(next)
    setBusy(false)
    if (!r.ok) setError(r.error || 'העריכה נכשלה')
  }

  return (
    <div className="flex w-full max-w-[85%] flex-col gap-2 rounded-card border border-outline-variant bg-surface p-3">
      <label className="sr-only" htmlFor={`${noteId}-input`}>עריכת ההודעה</label>
      <textarea
        id={`${noteId}-input`}
        ref={ref}
        dir="auto"
        rows={2}
        value={text}
        disabled={busy}
        aria-describedby={noteId}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            onCancel()
          }
        }}
        className={cx('scrollbar-thin w-full resize-none rounded-control bg-surface-container-low px-3 py-2 text-body-md text-on-surface', FOCUS_RING)}
      />
      <p id={noteId} className="text-label-md text-on-surface-variant">
        העריכה תיצור הסתעפות חדשה — השיחה המקורית נשמרת.
        {hadAttachments && ' הקבצים שצורפו להודעה המקורית לא יצורפו לנוסח החדש.'}
      </p>
      {error && (
        <p role="alert" className="text-label-md text-error">
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="text" size="sm" onClick={onCancel} disabled={busy}>
          ביטול
        </Button>
        <Button variant="filled" size="sm" icon="fork_right" loading={busy} disabled={!text.trim()} onClick={submit}>
          שליחה בהסתעפות חדשה
        </Button>
      </div>
    </div>
  )
}

export default memo(UserMessage)
