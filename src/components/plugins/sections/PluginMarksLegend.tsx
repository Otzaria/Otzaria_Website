import { cx } from '@/components/ui/cx'
import { PLUGIN_DOT_LABELS } from '@/lib/pluginSections'
import { TrustDotGlyph } from './PluginTrustDot'

/**
 * מקרא הנקודות — בכל רשימה שמוצגות בה נקודות, כי במגע אין רמז בריחוף.
 * kinds — רק הנקודות שיכולות להופיע במדור (במדור המאומתים — ירוקה בלבד).
 */
export default function PluginMarksLegend({ kinds = ['green', 'red'], className }: {
  kinds?: ('green' | 'red')[]
  className?: string
}) {
  return (
    <ul aria-label="מקרא הסימנים" className={cx('flex flex-wrap items-center gap-x-5 gap-y-1 text-body-sm text-on-surface-variant', className)}>
      {kinds.map((kind) => (
        <li key={kind} className="flex items-center gap-2">
          <TrustDotGlyph kind={kind} />
          <span>{PLUGIN_DOT_LABELS[kind]}</span>
        </li>
      ))}
    </ul>
  )
}
