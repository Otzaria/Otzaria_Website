import Link from 'next/link'
import AppIcon from '@/components/ui/AppIcon'
import { cx } from '@/components/ui/cx'
import { FOCUS_RING } from '@/components/ui/focusRing'

/**
 * הסתעפויות שיצאו מהודעה זו (forks[] של השיחה עם forkedFromMessageId תואם) — קישורים לשיחות החדשות.
 * @param {{ forks: any[] }} props
 */
export default function MessageForks({ forks }) {
  if (!forks?.length) return null
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-label-sm text-on-surface-variant">
      <span className="inline-flex items-center gap-1">
        <AppIcon name="fork_right" className="text-icon-xs" />
        {forks.length === 1 ? 'הסתעפות מכאן:' : 'הסתעפויות מכאן:'}
      </span>
      {forks.map((f) => (
        <Link
          key={f.id}
          href={`/library/ai/${encodeURIComponent(f.id)}`}
          prefetch={false}
          className={cx('rounded-sm text-primary underline underline-offset-4', FOCUS_RING)}
        >
          <span dir="auto">{f.title || 'שיחה'}</span>
          {f.createdByName && <span className="text-on-surface-variant"> ({f.createdByName})</span>}
        </Link>
      ))}
    </div>
  )
}
