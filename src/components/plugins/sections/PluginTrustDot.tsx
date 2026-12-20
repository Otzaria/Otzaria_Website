import Tooltip from '@/components/ui/Tooltip'
import { cx } from '@/components/ui/cx'
import { PLUGIN_DOT_LABELS, pluginDot } from '@/lib/pluginSections'

type MarkedPlugin = { isVerified?: boolean; aiTorahContent?: boolean }

const DOT_COLORS = { green: 'bg-success', red: 'bg-error' } as const

/** העיגול עצמו, בלי רמז — למקרא ולמקומות שהטקסט כתוב לידו */
export function TrustDotGlyph({ kind, className }: { kind: keyof typeof DOT_COLORS; className?: string }) {
  return <span aria-hidden="true" className={cx('inline-block size-2.5 shrink-0 rounded-full', DOT_COLORS[kind], className)} />
}

/**
 * הנקודה שליד שם התוסף: ירוקה — אומת ואושר; אדומה — תוכן תורני מבינה מלאכותית שלא אומת; אחרת כלום
 * (pluginDot). השם הנגיש ב-aria-label, ורמז בריחוף. במגע אין ריחוף, ולכן ברשימות יש גם מקרא.
 * בכרטיס היא מעל הקישור הנמתח (z-raised), כדי שהריחוף יגיע אליה.
 */
export default function PluginTrustDot({ plugin, className }: { plugin: MarkedPlugin; className?: string }) {
  const kind = pluginDot(plugin)
  if (!kind) return null
  const label = PLUGIN_DOT_LABELS[kind]
  return (
    <Tooltip content={label} compact className={cx('relative z-(--z-raised)', className)}>
      <span role="img" aria-label={label} className="flex size-5 items-center justify-center">
        <TrustDotGlyph kind={kind} />
      </span>
    </Tooltip>
  )
}
