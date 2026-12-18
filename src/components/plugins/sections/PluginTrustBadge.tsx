import { cx } from '@/components/ui/cx'
import { PLUGIN_DOT_LABELS, pluginDot } from '@/lib/pluginSections'
import { TrustDotGlyph } from './PluginTrustDot'

/**
 * הסימן בדף התוסף: אותה נקודה, והטקסט כתוב לידה (כאן אין צורך ברמז או במקרא). שורה ולא Badge —
 * הנוסח האדום ארוך, ובנייד הוא נשבר לשורות במקום לגלוש.
 */
export default function PluginTrustBadge({ plugin, className }: {
  plugin: { isVerified?: boolean; aiTorahContent?: boolean }
  className?: string
}) {
  const kind = pluginDot(plugin)
  if (!kind) return null
  return (
    <p className={cx('flex items-start gap-2 text-label-md text-on-surface', className)}>
      <TrustDotGlyph kind={kind} className="mt-[calc((1lh-0.625rem)/2)]" />
      <span>{PLUGIN_DOT_LABELS[kind]}</span>
    </p>
  )
}
