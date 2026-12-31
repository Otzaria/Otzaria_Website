'use client'

import { useEffect, useRef, useState } from 'react'
import Button from './Button'
import { cx } from './cx'

/** כמה זמן מוצג מצב "הועתק" / "נכשל" לפני החזרה למצב הרגיל */
export const COPY_FEEDBACK_MS = 2000

const FAILED_LABEL = 'ההעתקה נכשלה'

/**
 * העתקה בתיבה נסתרת ו-execCommand('copy') — לדפדפן בלי Clipboard API או בהקשר לא מאובטח (http).
 * התיבה נוספת ל-container (ליד הכפתור) ולא ל-body: בתוך חלון מודאלי שאר הדף inert, ושם אי אפשר
 * לבחור טקסט. הבחירה והפוקוס הקודמים משוחזרים אחרי ההעתקה.
 * @param {string} text
 * @param {HTMLElement} [container]
 */
function legacyCopy(text, container) {
  if (typeof document === 'undefined' || typeof document.execCommand !== 'function') return false
  const host = container ?? document.body
  if (!host) return false
  const selection = document.getSelection?.()
  const previousRange = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null
  const previousFocus = document.activeElement

  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.setAttribute('aria-hidden', 'true')
  textarea.tabIndex = -1
  // מחוץ למסך, בלי להזיז את הפריסה ובלי זום ב-iOS (גופן 16px)
  Object.assign(textarea.style, {
    position: 'fixed',
    top: '0',
    left: '-9999px',
    opacity: '0',
    fontSize: '16px',
    pointerEvents: 'none',
  })
  host.appendChild(textarea)
  let ok = false
  try {
    textarea.focus({ preventScroll: true })
    textarea.select()
    textarea.setSelectionRange(0, text.length)
    ok = document.execCommand('copy') === true
  } catch {
    ok = false
  } finally {
    textarea.remove()
    if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true })
    if (selection && previousRange) {
      selection.removeAllRanges()
      selection.addRange(previousRange)
    }
  }
  return ok
}

/**
 * העתקת טקסט ללוח: Clipboard API, ואם הוא חסר או נדחה — התיבה הנסתרת.
 * @param {string} text
 * @param {HTMLElement} [container] היכן לשים את התיבה הנסתרת (ברירת מחדל: body)
 * @returns {Promise<boolean>} האם ההעתקה הצליחה
 */
export async function copyText(text, container) {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // נדחה (הקשר לא מאובטח, אין הרשאה) — ננסה בדרך הישנה
  }
  return legacyCopy(text, container)
}

/**
 * כפתור "העתקה" כללי לכל האתר: מעתיק טקסט ללוח ומראה משוב קצר (אייקון ✓ ותווית "הועתק" למשך
 * כ-2 שניות), עם הכרזה מנומסת לקורא מסך (aria-live). כישלון — אייקון שגיאה והכרזה "ההעתקה נכשלה".
 *
 * text     — הטקסט, או פונקציה שמחזירה אותו (נקראת רק בלחיצה — לתוכן שמחושב או משתנה).
 * iconOnly — כפתור אייקון בלבד (ברירת מחדל); השם הנגיש הוא התווית הנוכחית.
 * onCopied — נקרא אחרי העתקה מוצלחת.
 *
 * @param {{
 *   text: string | (() => string),
 *   label?: string,
 *   copiedLabel?: string,
 *   iconOnly?: boolean,
 *   size?: 'sm' | 'md',
 *   variant?: import('./buttonStyles').ButtonVariant,
 *   className?: string,
 *   onCopied?: () => void,
 * }} props
 */
export default function CopyButton({
  text,
  label = 'העתקה',
  copiedLabel = 'הועתק',
  iconOnly = true,
  size = 'sm',
  variant = 'text',
  className,
  onCopied,
}) {
  const [status, setStatus] = useState(/** @type {'idle' | 'copied' | 'failed'} */ ('idle'))
  const [announcement, setAnnouncement] = useState('')
  const timerRef = useRef(/** @type {ReturnType<typeof setTimeout> | null} */ (null))
  const mountedRef = useRef(false)
  const wrapperRef = useRef(/** @type {HTMLSpanElement | null} */ (null))

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [])

  async function handleClick() {
    if (timerRef.current) clearTimeout(timerRef.current)
    // איפוס ההכרזה — כדי ש"הועתק" ייקרא שוב גם בלחיצה חוזרת
    setAnnouncement('')
    let value = ''
    try {
      value = typeof text === 'function' ? text() : text
    } catch {
      value = ''
    }
    const ok = await copyText(String(value ?? ''), wrapperRef.current ?? undefined)
    if (!mountedRef.current) return
    setStatus(ok ? 'copied' : 'failed')
    setAnnouncement(ok ? copiedLabel : FAILED_LABEL)
    if (ok) onCopied?.()
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      if (!mountedRef.current) return
      setStatus('idle')
      setAnnouncement('')
    }, COPY_FEEDBACK_MS)
  }

  const currentLabel = status === 'copied' ? copiedLabel : status === 'failed' ? FAILED_LABEL : label
  const icon = status === 'copied' ? 'check' : status === 'failed' ? 'error' : 'content_copy'

  return (
    <span ref={wrapperRef} className={cx('inline-flex', className)}>
      {iconOnly ? (
        <Button variant={variant} size={size} icon={icon} iconOnly aria-label={currentLabel} onClick={handleClick} />
      ) : (
        <Button variant={variant} size={size} icon={icon} onClick={handleClick}>
          {currentLabel}
        </Button>
      )}
      <span className="sr-only" role="status" aria-live="polite">
        {announcement}
      </span>
    </span>
  )
}
