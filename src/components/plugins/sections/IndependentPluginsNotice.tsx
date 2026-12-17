import AppIcon from '@/components/ui/AppIcon'
import Notice from '@/components/ui/Notice'
import { cx } from '@/components/ui/cx'
import { INDEPENDENT_PLUGINS_NOTICE } from '@/lib/pluginSections'

/**
 * ההודעה הקבועה של התוספים העצמאיים. prominent — בראש המדור (Notice במשטח info); בלי — שורה שקטה
 * (בדף של תוסף שלא אומת). מידע קבוע, ולכן בלי role="status" שמוכרז כשהוא מופיע.
 */
export default function IndependentPluginsNotice({ prominent = false, className }: { prominent?: boolean; className?: string }) {
  if (prominent) {
    return <Notice tone="info" role={null} className={className}>{INDEPENDENT_PLUGINS_NOTICE}</Notice>
  }
  return (
    <p className={cx('flex items-start gap-2 text-body-sm text-on-surface-variant', className)}>
      <AppIcon name="info" className="mt-px shrink-0 text-[1.15rem]" />
      <span className="min-w-0 flex-1">{INDEPENDENT_PLUGINS_NOTICE}</span>
    </p>
  )
}
