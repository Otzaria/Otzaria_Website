'use client'

import { useId } from 'react'
import Button from '@/components/ui/Button'
import RelativeTime from '@/components/ui/RelativeTime'
import Switch from '@/components/ui/Switch'
import { TrustDotGlyph } from '@/components/plugins/sections/PluginTrustDot'
import { PLUGIN_SECTION_TEXTS, pluginDot } from '@/lib/pluginSections'

/**
 * "מדור בחנות" במגירת התוסף: אימות הקובץ הנוכחי כהרחבה לאוצריא (או ביטול האימות של כל הגרסאות), ותיקון
 * ההצהרה על תוכן תורני שנכתב בבינה מלאכותית. נשמר מיד (PUT /api/admin/plugins/<id>/verification).
 * קובץ חדש (עדכון של המפתח) אינו מאומת עד שמאמתים אותו כאן או באישור העדכון.
 *
 * @param {{ plugin: any, busy: boolean, onSave: (plugin: any, marks: { isVerified?: boolean, aiTorahContent?: boolean }) => Promise<boolean> }} props
 */
export default function PluginVerificationSection({ plugin, busy, onSave }) {
  const headingId = useId()
  const verified = plugin.isVerified === true
  const dot = pluginDot(plugin)
  // גרסאות שאומתו בעבר, כשהקובץ הנוכחי לא אומת — אפשר לאמת גם אותו או לבטל את כולן
  const earlierVersions = verified ? [] : [...new Set((plugin.verifiedArtifacts || []).map((a) => a.version))]

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h3 id={headingId} className="text-title-sm text-on-surface">מדור בחנות</h3>
      <div className="flex flex-col gap-3 rounded-(--radius-control) bg-surface px-4 py-3">
        <div className="flex items-start gap-2">
          {dot && <TrustDotGlyph kind={dot} className="mt-[calc((1lh-0.625rem)/2)]" />}
          <div className="min-w-0 flex-1 text-body-md text-on-surface">
            <p>{verified ? PLUGIN_SECTION_TEXTS.verified.title : PLUGIN_SECTION_TEXTS.independent.title}</p>
            <p className="text-body-sm text-on-surface-variant">
              {verified ? (
                <>
                  אומת ואושר על ידי אוצריא
                  {plugin.verifiedAt && <> · <RelativeTime date={plugin.verifiedAt} /></>}
                  {plugin.verifiedBy?.name && <> · <bdi>{plugin.verifiedBy.name}</bdi></>}
                </>
              ) : earlierVersions.length > 0 ? (
                <>הקובץ הנוכחי לא אומת. אומתו בעבר: <bdi dir="ltr">{earlierVersions.join(', ')}</bdi>.</>
              ) : 'לא אומת. מוצג למשתמשים עם ההודעה הקבועה של התוספים העצמאיים.'}
            </p>
          </div>
        </div>
        <Button
          variant={verified ? 'text' : 'tonal'}
          size="sm"
          icon={verified ? 'undo' : 'verified'}
          onClick={() => onSave(plugin, { isVerified: !verified })}
          disabled={busy}
          className="self-start"
        >
          {verified ? 'בטל את האימות' : 'אמת כהרחבה לאוצריא'}
        </Button>
        {earlierVersions.length > 0 && (
          <Button
            variant="text"
            size="sm"
            icon="undo"
            onClick={() => onSave(plugin, { isVerified: false })}
            disabled={busy}
            className="self-start"
          >
            בטל את האימות של הגרסאות הקודמות
          </Button>
        )}
      </div>
      <Switch
        checked={plugin.aiTorahContent === true}
        onChange={(next) => onSave(plugin, { aiTorahContent: next })}
        disabled={busy}
        label="תוכן תורני שנכתב בבינה מלאכותית"
        description="הצהרת המפתח בטופס ההעלאה; אפשר לתקן כאן. בתוסף שלא אומת — נקודה אדומה ליד השם בחנות ובאוצריא."
      />
    </section>
  )
}
