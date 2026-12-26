import Link from 'next/link'
import AppIcon from '@/components/ui/AppIcon'
import { cx } from '@/components/ui/cx'
import { FOCUS_RING } from '@/components/ui/focusRing'

/**
 * פס בראש שיחה שהיא הסתעפות: "הסתעפות מתוך: <כותרת המקור>" עם קישור חזרה לשיחה המקורית.
 * @param {{ forkedFrom: { conversationId: string, title?: string|null } }} props
 */
export default function ForkBanner({ forkedFrom }) {
  if (!forkedFrom?.conversationId) return null
  return (
    <p className="mx-auto flex w-full max-w-3xl items-center gap-2 rounded-control bg-surface-container px-3 py-2 text-body-sm text-on-surface-variant">
      <AppIcon name="fork_right" className="shrink-0 text-icon-sm" />
      <span className="min-w-0">
        הסתעפות מתוך:{' '}
        <Link
          href={`/library/ai/${encodeURIComponent(forkedFrom.conversationId)}`}
          prefetch={false}
          className={cx('rounded-sm font-medium text-primary underline underline-offset-4', FOCUS_RING)}
        >
          <span dir="auto">{forkedFrom.title || 'השיחה המקורית'}</span>
        </Link>
      </span>
    </p>
  )
}
