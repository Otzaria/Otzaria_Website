'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { isNearBottom } from './stickToBottom'

/**
 * גלילה אוטומטית לתחתית בשרשור: כל עוד הקורא בתחתית, תוכן שגדל (טקסט חי, תמונה שנטענה) גולל איתו
 * (ResizeObserver על התוכן). גלל למעלה — הגלילה האוטומטית נעצרת, ו-atBottom=false מציג "לסוף השיחה".
 * @param {import('react').RefObject<HTMLElement|null>} scrollRef  אזור הגלילה
 * @param {import('react').RefObject<HTMLElement|null>} contentRef  התוכן שבתוכו
 */
export function useStickToBottom(scrollRef, contentRef) {
  const stickRef = useRef(true)
  const [atBottom, setAtBottom] = useState(true)

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollRef.current
    if (!el) return
    stickRef.current = true
    setAtBottom(true)
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (smooth && !reduce && typeof el.scrollTo === 'function') el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    else el.scrollTop = el.scrollHeight
  }, [scrollRef])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return undefined
    const onScroll = () => {
      const bottom = isNearBottom(el)
      stickRef.current = bottom
      setAtBottom(bottom)
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [scrollRef])

  useEffect(() => {
    const el = scrollRef.current
    const content = contentRef.current
    if (!el || !content || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(() => {
      if (stickRef.current) el.scrollTop = el.scrollHeight
    })
    ro.observe(content)
    return () => ro.disconnect()
  }, [scrollRef, contentRef])

  return { atBottom, scrollToBottom }
}
