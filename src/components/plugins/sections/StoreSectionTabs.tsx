'use client'

import SegmentedControl from '@/components/ui/SegmentedControl'
import { cx } from '@/components/ui/cx'
import { PLUGIN_SECTIONS, PLUGIN_SECTION_TEXTS } from '@/lib/pluginSections'
import IndependentPluginsNotice from './IndependentPluginsNotice'
import PluginMarksLegend from './PluginMarksLegend'
import type { StoreSection } from './useStoreSection'

/**
 * שני מדורי החנות כפקד מקוטע: "הרחבות לאוצריא" ראשון (מימין) וברירת המחדל, "תוספים עצמאיים" אחריו.
 * מתחת: במדור המאומתים — שורת ההסבר שלו; בעצמאיים — ההודעה הקבועה. ואחריהן מקרא הנקודות שבדף.
 * counts — מספר התוספים בכל מדור, בתווית (בחיפוש — כמה תוצאות יש במדור השני).
 */
export default function StoreSectionTabs({ section, onChange, counts, legendKinds = [], className }: {
  section: StoreSection
  onChange: (section: StoreSection) => void
  counts?: Partial<Record<StoreSection, number>>
  /** הנקודות שמופיעות ברשימה המוצגת (presentDotKinds) — ריק: בלי מקרא */
  legendKinds?: ('green' | 'red')[]
  className?: string
}) {
  const options = (PLUGIN_SECTIONS as StoreSection[]).map((value) => {
    const count = counts?.[value]
    const title = PLUGIN_SECTION_TEXTS[value].title
    return {
      value,
      label: typeof count === 'number'
        ? <>{title} <span className="tabular-nums opacity-80">({count.toLocaleString('he-IL')})</span></>
        : title
    }
  })

  return (
    <div className={cx('flex flex-col gap-3', className)}>
      <SegmentedControl
        label="מדורי החנות"
        options={options}
        value={section}
        onChange={(value: string) => onChange(value as StoreSection)}
        className="self-start"
      />
      {section === 'verified'
        ? <p className="text-body-sm text-on-surface-variant">{PLUGIN_SECTION_TEXTS.verified.subtitle}</p>
        : <IndependentPluginsNotice prominent />}
      {legendKinds.length > 0 && <PluginMarksLegend kinds={legendKinds} />}
    </div>
  )
}
