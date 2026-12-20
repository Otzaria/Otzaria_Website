'use client'

import { useEffect, useMemo, useRef } from 'react'
import { TEXTAREA_MIRROR_PROPERTIES } from '@/lib/editorUtils'

// סמן שחרור לגרירת טקסט בתוך textarea. כרום (נבדק בגרסה 159) מצייר סמן גרירה ב-contenteditable
// אבל לא ב-textarea, ולכן בגרירת מילה בעורך אי אפשר לראות לאן היא תיפול. כאן מציירים סמן משלנו
// במקום שהדפדפן ישחרר אליו בפועל (document.caretPositionFromPoint מחזיר את ה-textarea עצמו
// ואת המיקום בערך שלו). פיירפוקס מצייר סמן משלו, והסמן שלנו נופל בדיוק עליו.
//
// הכל אימפרטיבי, בלי state של React: dragover נורה עשרות פעמים בשנייה, ורינדור של העורך בכל
// פעם היה מכביד על מחשבים חלשים. המראה (mirror) — עותק נסתר של הטקסט באותו עיצוב, שממנו
// נמדד מיקום התו — נבנה פעם אחת בכניסת הגרירה ל-textarea ומוסר ביציאה/בשחרור.

function createMirror(textarea) {
  const computed = window.getComputedStyle(textarea)
  const mirror = document.createElement('div')
  mirror.setAttribute('aria-hidden', 'true')
  TEXTAREA_MIRROR_PROPERTIES.forEach((property) => {
    mirror.style[property] = computed[property]
  })
  Object.assign(mirror.style, {
    position: 'fixed',
    visibility: 'hidden',
    pointerEvents: 'none',
    margin: '0',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'break-word',
    wordBreak: computed.wordBreak,
    direction: computed.direction,
  })
  // תו ברוחב אפס בסוף: אחרי '\n' אחרון ה-textarea מציג שורה ריקה, ו-div בלעדיו לא
  mirror.textContent = `${textarea.value}​`
  document.body.appendChild(mirror)
  return mirror
}

function createIndicator() {
  const indicator = document.createElement('div')
  indicator.setAttribute('aria-hidden', 'true')
  Object.assign(indicator.style, {
    position: 'fixed',
    width: '2px',
    pointerEvents: 'none',
    zIndex: '60',
    display: 'none',
  })
  document.body.appendChild(indicator)
  return indicator
}

/**
 * מחזיר handlers לגרירה (onDragOver/onDragLeave/onDrop) שיש לפזר על ה-textarea.
 * לא מבטל את התנהגות הגרירה של הדפדפן — רק מוסיף את הסמן.
 *
 * @param {{ current: HTMLTextAreaElement | null }} textareaRef
 */
export default function useTextareaDropCaret(textareaRef) {
  const stateRef = useRef({ mirror: null, indicator: null, frame: 0, x: 0, y: 0 })

  const handlers = useMemo(() => {
    const state = stateRef.current

    const hide = () => {
      if (state.frame) cancelAnimationFrame(state.frame)
      state.frame = 0
      if (state.indicator) state.indicator.style.display = 'none'
    }

    const reset = () => {
      hide()
      state.mirror?.remove()
      state.mirror = null
    }

    const update = () => {
      state.frame = 0
      const textarea = textareaRef.current
      const position = textarea && document.caretPositionFromPoint?.(state.x, state.y)
      if (!position || position.offsetNode !== textarea) {
        hide()
        return
      }

      if (!state.mirror) state.mirror = createMirror(textarea)
      if (!state.indicator) state.indicator = createIndicator()
      const { mirror, indicator } = state
      const box = textarea.getBoundingClientRect()
      mirror.style.top = `${box.top}px`
      mirror.style.left = `${box.left}px`
      // הדפדפן גולל את ה-textarea כשגוררים ליד הקצה
      mirror.scrollTop = textarea.scrollTop

      const textNode = mirror.firstChild
      const range = document.createRange()
      range.setStart(textNode, Math.min(position.offset, textNode.length))
      range.collapse(true)
      const rect = range.getClientRects()[0] || range.getBoundingClientRect()
      if (!rect || rect.height === 0 || rect.top < box.top || rect.bottom > box.bottom) {
        hide()
        return
      }

      Object.assign(indicator.style, {
        display: 'block',
        top: `${rect.top}px`,
        left: `${rect.left - 1}px`,
        height: `${rect.height}px`,
        background: window.getComputedStyle(textarea).color,
      })
    }

    return {
      onDragOver(event) {
        if (!event.dataTransfer?.types?.includes('text/plain')) return
        // dragover נורה ברציפות גם כשהעכבר עומד: מחשבים רק כשהוא זז, ולכל היותר פעם בפריים
        if (event.clientX === state.x && event.clientY === state.y && state.indicator?.style.display === 'block') return
        state.x = event.clientX
        state.y = event.clientY
        if (!state.frame) state.frame = requestAnimationFrame(update)
      },
      onDragLeave(event) {
        // כרום שולח לפעמים dragleave במעבר בתוך השדה עצמו — מתעלמים כשהעכבר עדיין בתוכו
        const box = textareaRef.current?.getBoundingClientRect()
        if (box && event.clientX > box.left && event.clientX < box.right && event.clientY > box.top && event.clientY < box.bottom) return
        reset()
      },
      onDrop: reset,
      onDragEnd: reset,
      reset,
    }
  }, [textareaRef])

  useEffect(() => {
    const { reset } = handlers
    const state = stateRef.current
    // גרירה שהסתיימה מחוץ לשדה (או בוטלה ב-Esc) לא תמיד מגיעה ל-textarea
    window.addEventListener('drop', reset, true)
    window.addEventListener('dragend', reset, true)
    return () => {
      window.removeEventListener('drop', reset, true)
      window.removeEventListener('dragend', reset, true)
      reset()
      state.indicator?.remove()
      state.indicator = null
    }
  }, [handlers])

  return handlers
}
