'use client'

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import Button from '@/components/ui/Button'
import Notice from '@/components/ui/Notice'
import AppIcon from '@/components/ui/AppIcon'
import { cx } from '@/components/ui/cx'
import { ACCEPT_ATTR } from '@/lib/ai/attachments'
import AttachmentChips from './AttachmentChips'
import ModelPicker from './ModelPicker'
import { shouldSubmitOnKeyDown } from './composerKeys'
import { useAttachmentUploads } from './useAttachmentUploads'
import { useDraft } from './useDraft'
import { useModels } from './useModels'

export const MAX_TEXT_CHARS = 100_000
// מונה התווים מופיע רק כשמתקרבים למגבלה
const COUNTER_FROM = 90_000
export const DEFAULT_PLACEHOLDER = 'כתבו הודעה ל-Otzaria AI…'

function isCoarsePointer() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches
}

function dragHasFiles(event) {
  return Array.from(event.dataTransfer?.types || []).includes('Files')
}

/**
 * תיבת הכתיבה של צ'אט ה-AI: שדה טקסט שגדל עם התוכן, קבצים מצורפים (כפתור, גרירה, הדבקה), בורר מודל,
 * ושליחה / עצירת התשובה. הטקסט נשמר כטיוטה (useDraft) לפי draftKey.
 *
 * onSend מחזיר { ok } — ok: הטקסט, הקבצים והטיוטה מתנקים; אחרת הכול נשאר לניסיון נוסף.
 * running + onStop — במקום "שליחה" מוצג "עצירת התשובה" (גם כשיש טקסט בשדה). blockedReason — הודעה מעל
 * התיבה, השליחה חסומה וההקלדה מותרת. ההורה אחראי לרוחב המרבי ולריפוד של האזור הבטוח בתחתית המסך.
 *
 * @param {{
 *   draftKey: string,
 *   onSend: (payload: { text: string, attachmentIds: string[], attachments: import('./useAttachmentUploads').UploadedAttachment[], model: string|null }) => Promise<{ ok: boolean }>,
 *   onStop?: () => void, running?: boolean, stopping?: boolean, sending?: boolean, blockedReason?: string|null,
 *   aboveSlot?: import('react').ReactNode, placeholder?: string, autoFocus?: boolean, focusKey?: any, className?: string
 * }} props
 */
export default function Composer({
  draftKey,
  onSend,
  onStop,
  running = false,
  stopping = false,
  sending = false,
  blockedReason = null,
  aboveSlot = null,
  placeholder = DEFAULT_PLACEHOLDER,
  autoFocus = false,
  focusKey,
  className,
}) {
  const [text, setText, clearDraft] = useDraft(draftKey)
  const uploads = useAttachmentUploads()
  const { models, model, setModel } = useModels()
  const textareaRef = useRef(null)
  const fileInputRef = useRef(null)
  // נעילה סינכרונית מפני שליחה כפולה (שני Enter מהירים — לפני שהמצב מתעדכן)
  const inFlightRef = useRef(false)
  const [submitting, setSubmitting] = useState(false)
  const [dragging, setDragging] = useState(false)
  const dragDepthRef = useRef(0)
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const ids = { input: `composer-${uid}-input`, blocked: `composer-${uid}-blocked`, uploadHint: `composer-${uid}-upload-hint`, length: `composer-${uid}-length` }

  const trimmed = text.trim()
  const tooLong = trimmed.length > MAX_TEXT_CHARS
  const showCounter = trimmed.length >= COUNTER_FROM
  const hasContent = trimmed.length > 0 || uploads.readyIds.length > 0
  const showStop = running && typeof onStop === 'function'
  const canSubmit = hasContent && !uploads.uploading && !uploads.hasErrors && !sending && !submitting && !blockedReason && !tooLong && !running

  // גובה השדה לפי התוכן (עד 40vh — משם גלילה); מתאפס אחרי שליחה, כשהטקסט מתרוקן
  useLayoutEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [text])

  const autoFocusRef = useRef(autoFocus)
  useEffect(() => {
    if (autoFocusRef.current) textareaRef.current?.focus()
  }, [])

  const focusKeyRef = useRef(focusKey)
  useEffect(() => {
    if (Object.is(focusKeyRef.current, focusKey)) return
    focusKeyRef.current = focusKey
    textareaRef.current?.focus()
  }, [focusKey])

  const submit = async () => {
    if (!canSubmit || inFlightRef.current) return
    inFlightRef.current = true
    setSubmitting(true)
    // המפתח שממנו נשלחה ההודעה — בשיחה חדשה הוא מתחלף בזמן השליחה (ניווט לשיחה שנוצרה)
    const sentFromKey = draftKey
    let ok = false
    try {
      const result = await onSend({ text: trimmed, attachmentIds: uploads.readyIds, attachments: uploads.readyAttachments, model: model ?? null })
      ok = Boolean(result?.ok)
    } catch {
      ok = false
    } finally {
      inFlightRef.current = false
      setSubmitting(false)
    }
    if (ok) {
      clearDraft(sentFromKey)
      uploads.reset()
      textareaRef.current?.focus()
    }
  }

  const onKeyDown = (event) => {
    const keyInfo = {
      key: event.key,
      shiftKey: event.shiftKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      altKey: event.altKey,
      isComposing: event.nativeEvent?.isComposing,
      keyCode: event.keyCode,
    }
    if (!shouldSubmitOnKeyDown(keyInfo, { coarsePointer: isCoarsePointer() })) return
    event.preventDefault()
    submit()
  }

  // הדבקה: רק כשיש קבצים בלוח (צילום מסך) — טקסט רגיל ממשיך כרגיל
  const onPaste = (event) => {
    const files = Array.from(event.clipboardData?.files || [])
    if (files.length === 0) return
    event.preventDefault()
    uploads.add(files)
  }

  // גרירה: מונה כניסות/יציאות — מעבר מעל רכיב פנימי לא מכבה את ההדגשה
  const dropHandlers = {
    onDragEnter: (event) => {
      if (!dragHasFiles(event)) return
      event.preventDefault()
      dragDepthRef.current += 1
      setDragging(true)
    },
    onDragOver: (event) => {
      if (!dragHasFiles(event)) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    },
    onDragLeave: (event) => {
      if (!dragHasFiles(event)) return
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
      if (dragDepthRef.current === 0) setDragging(false)
    },
    onDrop: (event) => {
      if (!dragHasFiles(event)) return
      event.preventDefault()
      dragDepthRef.current = 0
      setDragging(false)
      uploads.add(Array.from(event.dataTransfer?.files || []))
    },
  }

  const onFilesPicked = (event) => {
    uploads.add(Array.from(event.target.files || []))
    // אותו קובץ שוב — עדיין אירוע change
    event.target.value = ''
  }

  const describedBy = [blockedReason && ids.blocked, uploads.hasErrors && ids.uploadHint, (showCounter || tooLong) && ids.length].filter(Boolean).join(' ')

  return (
    <div className={cx('flex flex-col gap-2', className)}>
      {aboveSlot}
      {blockedReason && (
        <Notice tone="info" id={ids.blocked}>
          {blockedReason}
        </Notice>
      )}
      <div
        {...dropHandlers}
        className={cx(
          'relative flex flex-col rounded-dialog border bg-surface shadow-raised transition-colors motion-reduce:transition-none',
          dragging ? 'border-primary' : 'border-outline-variant focus-within:border-primary'
        )}
      >
        <AttachmentChips items={uploads.items} onRemove={uploads.remove} className="px-3 pt-3" />
        {uploads.hasErrors && (
          <p id={ids.uploadHint} className="px-4 pt-2 text-body-sm text-error">
            הסירו את הקבצים שנכשלו כדי לשלוח
          </p>
        )}
        <label htmlFor={ids.input} className="sr-only">
          הודעה
        </label>
        <textarea
          ref={textareaRef}
          id={ids.input}
          rows={1}
          dir="auto"
          value={text}
          placeholder={placeholder}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          aria-describedby={describedBy || undefined}
          aria-invalid={tooLong || undefined}
          className="block max-h-[40vh] min-h-12 w-full resize-none overflow-y-auto bg-transparent px-4 pt-3 pb-1 text-body-lg text-on-surface placeholder:text-on-surface-variant focus:outline-none"
        />
        {(showCounter || tooLong) && <LengthNote id={ids.length} length={trimmed.length} tooLong={tooLong} />}
        <div className="flex items-center gap-1 px-2 pb-2">
          <Button variant="text" size="sm" iconOnly icon="upload_file" aria-label="צירוף קבצים" onClick={() => fileInputRef.current?.click()} />
          <input ref={fileInputRef} type="file" multiple accept={ACCEPT_ATTR} onChange={onFilesPicked} className="hidden" tabIndex={-1} aria-hidden="true" data-testid="composer-file-input" />
          <ModelPicker value={model} onChange={setModel} models={models} className="min-w-0" />
          <div className="min-w-0 flex-1" />
          {showStop ? (
            <Button
              variant="tonal"
              size="sm"
              iconOnly
              icon="stop_circle"
              aria-label="עצירת התשובה"
              loading={stopping}
              softDisabled={stopping}
              onClick={() => onStop()}
            />
          ) : (
            <Button
              variant="filled"
              size="sm"
              iconOnly
              icon="arrow_upward"
              aria-label="שליחה"
              loading={sending || submitting}
              softDisabled={!canSubmit}
              onClick={submit}
            />
          )}
        </div>
        {dragging && <DropOverlay />}
      </div>
    </div>
  )
}

/** מונה תווים ליד המגבלה, והודעת שגיאה כשעוברים אותה */
function LengthNote({ id, length, tooLong }) {
  return (
    <p id={id} className={cx('px-4 pb-1 text-label-sm', tooLong ? 'text-error' : 'text-on-surface-variant')}>
      {tooLong ? 'ההודעה ארוכה מדי. ' : ''}
      <span dir="ltr" className="tabular-nums">
        {length.toLocaleString('en-US')} / {MAX_TEXT_CHARS.toLocaleString('en-US')}
      </span>{' '}
      תווים
    </p>
  )
}

/** שכבת "שחררו כדי לצרף" בזמן גרירת קבצים מעל התיבה (לא תופסת את אירועי הגרירה) */
function DropOverlay() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 rounded-dialog border-2 border-dashed border-primary bg-surface-container-low/90 text-label-lg text-primary"
    >
      <AppIcon name="upload_file" className="text-icon-lg" />
      שחררו כדי לצרף
    </div>
  )
}
