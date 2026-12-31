'use client'

import Link from 'next/link'
import AppIcon from '@/components/ui/AppIcon'
import Loader from '@/components/ui/Loader'
import { cx } from '@/components/ui/cx'
import { FOCUS_RING_INSET } from '@/components/ui/focusRing'
import { fullDateText } from '@/lib/adminTerms'
import { listTimeText } from './timeFormat'

/**
 * שורה בסרגל השיחות: כותרת, מי פתח ומתי עודכנה. סימון לשיחה שבה נכתבת תשובה כרגע (מחוון) ולשיחה
 * שהיא הסתעפות (אייקון). בחיפוש שנמצא בתוכן — קטע מההודעה (snippet). בלי תמונות פרופיל.
 *
 * @param {{ conversation: any, active?: boolean, onNavigate?: () => void }} props
 */
export default function ConversationListItem({ conversation: c, active = false, onNavigate }) {
  const time = listTimeText(c.lastMessageAt)
  return (
    <li>
      <Link
        href={`/library/ai/${encodeURIComponent(c.id)}`}
        prefetch={false}
        aria-current={active ? 'page' : undefined}
        onClick={onNavigate}
        className={cx(
          'block rounded-control px-3 py-2 transition-colors',
          active ? 'bg-secondary-container text-on-secondary-container' : 'text-on-surface hover:bg-surface-container-high',
          FOCUS_RING_INSET,
        )}
      >
        <span className="flex items-center gap-1.5">
          {c.forkedFrom && (
            <span className="shrink-0 text-on-surface-variant" title="הסתעפות">
              <AppIcon name="fork_right" className="text-icon-xs" />
              <span className="sr-only">הסתעפות: </span>
            </span>
          )}
          <span dir="auto" className="min-w-0 flex-1 truncate text-body-md" title={c.title}>
            {c.title || 'שיחה חדשה'}
          </span>
          {c.activeRun && (
            <span className="shrink-0 text-primary">
              <Loader size="inline" decorative />
              <span className="sr-only">תשובה נכתבת עכשיו</span>
            </span>
          )}
        </span>
        <span className="mt-0.5 flex items-center gap-1 text-label-sm text-on-surface-variant">
          <span dir="auto" className="min-w-0 truncate">{c.createdByName}</span>
          {time && (
            <>
              <span aria-hidden="true">·</span>
              <time className="shrink-0" dateTime={new Date(c.lastMessageAt).toISOString()} title={fullDateText(c.lastMessageAt)} suppressHydrationWarning>
                {time}
              </time>
            </>
          )}
        </span>
        {c.snippet && (
          <span dir="auto" className="mt-1 line-clamp-2 block text-body-sm text-on-surface-variant">
            {c.snippet}
          </span>
        )}
      </Link>
    </li>
  )
}
