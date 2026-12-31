'use client'

import { useId, useState } from 'react'
import AppIcon from '@/components/ui/AppIcon'
import Loader from '@/components/ui/Loader'
import { cx } from '@/components/ui/cx'
import { FOCUS_RING } from '@/components/ui/focusRing'

/**
 * "חשיבה" — סיכום החשיבה של המודל, מקופל כברירת מחדל. בזמן שהמודל עוד חושב (אין עדיין טקסט תשובה) —
 * "חושב…" עם מחוון.
 * @param {{ text: string, thinkingNow?: boolean }} props
 */
export default function ThinkingSection({ text, thinkingNow = false }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  if (!text && !thinkingNow) return null
  return (
    <div className="text-body-sm">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        disabled={!text}
        onClick={() => setOpen((o) => !o)}
        className={cx('inline-flex items-center gap-1.5 rounded-control px-1.5 py-1 text-on-surface-variant hover:bg-surface-container-high disabled:hover:bg-transparent', FOCUS_RING)}
      >
        <AppIcon name="lightbulb" className="text-icon-sm" />
        <span>{thinkingNow ? 'חושב…' : 'חשיבה'}</span>
        {thinkingNow && <Loader size="inline" decorative />}
        {text && <AppIcon name={open ? 'expand_less' : 'expand_more'} className="text-icon-sm" />}
      </button>
      {open && text && (
        <div id={id} dir="auto" className="mt-1 whitespace-pre-wrap break-words border-s-2 border-outline-variant ps-3 text-on-surface-variant">
          {text}
        </div>
      )}
    </div>
  )
}
