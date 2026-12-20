'use client'

import { useEffect, useRef } from 'react'
import { widthFromDrag, widthFromKey } from '@/components/editor/panelResizeLogic'

/**
 * ידית גרירה לשינוי רוחב של פאנל צד (role="separator"): גרירה בעכבר/מגע, חיצים במקלדת,
 * ולחיצה כפולה מחזירה לרוחב ברירת המחדל.
 *
 * בזמן הגרירה הרוחב נקבע ישירות על אלמנט הפאנל (panelRef), בלי רינדור של React בכל תזוזה —
 * שאר העורך (וספר שלם בתוכו) לא מצויר מחדש. רק בשחרור הרוחב נמסר ל-onResize ונשמר.
 *
 * @param {{
 *   panelRef: { current: HTMLElement | null },
 *   width: number,
 *   min: number,
 *   max: number,
 *   defaultWidth: number,
 *   growDirection: 1 | -1,   // 1: גרירה ימינה מרחיבה (פאנל בצד שמאל)
 *   onResize: (width: number) => void,
 *   label: string,
 * }} props
 */
export default function PanelResizeHandle({ panelRef, width, min, max, defaultWidth, growDirection, onResize, label }) {
  const dragRef = useRef(null)

  // שחזור גם אם הידית נעלמה בזמן הגרירה (למשל סגירת העורך).
  useEffect(() => () => {
    const drag = dragRef.current
    if (!drag) return
    drag.panel.style.transition = drag.transition
    document.body.style.userSelect = drag.userSelect
    document.body.style.cursor = drag.cursor
    dragRef.current = null
  }, [])

  const finishDrag = (event) => {
    const drag = dragRef.current
    if (!drag || event.pointerId !== drag.pointerId) return
    dragRef.current = null
    drag.panel.style.transition = drag.transition
    document.body.style.userSelect = drag.userSelect
    document.body.style.cursor = drag.cursor
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    onResize(drag.width)
  }

  const handlePointerDown = (event) => {
    if (event.button !== 0 || !panelRef.current || dragRef.current) return
    event.preventDefault()
    const panel = panelRef.current
    dragRef.current = {
      panel,
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: panel.getBoundingClientRect().width,
      width,
      transition: panel.style.transition,
      userSelect: document.body.style.userSelect,
      cursor: document.body.style.cursor,
    }
    // בלי אנימציית הרוחב של הפאנל בזמן גרירה — אחרת הוא "נגרר" באיחור אחרי העכבר
    panel.style.transition = 'none'
    document.body.style.userSelect = 'none'
    document.body.style.cursor = 'col-resize'
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  const handlePointerMove = (event) => {
    const drag = dragRef.current
    if (!drag || event.pointerId !== drag.pointerId || !panelRef.current) return
    drag.width = widthFromDrag({ startWidth: drag.startWidth, startX: drag.startX, currentX: event.clientX, growDirection, min, max })
    panelRef.current.style.width = `${drag.width}px`
  }

  const handleKeyDown = (event) => {
    const next = widthFromKey({ width, key: event.key, growDirection, min, max })
    if (next === null) return
    event.preventDefault()
    onResize(next)
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      title={`${label} (גרירה; לחיצה כפולה — רוחב רגיל)`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onLostPointerCapture={finishDrag}
      onKeyDown={handleKeyDown}
      onDoubleClick={() => onResize(defaultWidth)}
      className="w-1.5 shrink-0 cursor-col-resize touch-none bg-transparent hover:bg-primary/30 active:bg-primary/40 focus-visible:bg-primary/40 focus-visible:outline-none transition-colors"
    />
  )
}
