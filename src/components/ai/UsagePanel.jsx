'use client'

import { useId } from 'react'
import ProgressBar from '@/components/ui/ProgressBar'
import Notice from '@/components/ui/Notice'
import { cx } from '@/components/ui/cx'
import { clampPercent, formatUsd, resetLabel, usageTone } from './usageFormat'

// ProgressBar יודע רק primary/success — גוון אזהרה/שגיאה נקבע במילוי הפנימי דרך המעטפת (תפקידי צבע בלבד, לא רמפות)
const TONE_FILL = {
  normal: '',
  high: '[&>div>div]:bg-on-warning-container',
  full: '[&>div>div]:bg-error'
}

const EXCEEDED_FALLBACK = {
  blocked: 'הגישה לצ\'אט חסומה כרגע',
  session: 'המכסה של הסשן הנוכחי נוצלה',
  week: 'המכסה השבועית נוצלה'
}

function UsageRow({ label, window, compact }) {
  const labelId = useId()
  const percent = clampPercent(window?.percent)
  const tone = usageTone(percent)
  const reset = resetLabel(window)
  const hasUsd = window?.usedUsd != null && window?.limitUsd != null
  return (
    <div className={cx('flex flex-col', compact ? 'gap-1' : 'gap-1.5')}>
      <div className="flex items-baseline justify-between gap-3">
        <span id={labelId} className={cx('text-on-surface', compact ? 'text-label-md' : 'text-title-sm')}>{label}</span>
        <span className="text-body-sm text-on-surface-variant">{percent}% בשימוש</span>
      </div>
      <div className={TONE_FILL[tone]}>
        <ProgressBar value={percent} max={100} labelledBy={labelId} valueText={`${percent}% בשימוש`} size={compact ? 'sm' : 'md'} />
      </div>
      {(reset || hasUsd) && (
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-body-sm text-on-surface-variant">
          <span>{reset}</span>
          {hasUsd && <span dir="ltr">{`${formatUsd(window.usedUsd)} מתוך ${formatUsd(window.limitUsd)}`}</span>}
        </div>
      )}
    </div>
  )
}

/**
 * שתי שורות שימוש (סשן נוכחי, שבוע נוכחי) + הודעה כשהמכסה נוצלה או הגישה חסומה.
 * @param {{ quota: { session?: object, week?: object, blocked?: boolean, exceeded?: 'blocked' | 'week' | 'session' | null,
 *   message?: string | null } | null, compact?: boolean }} props
 */
export default function UsagePanel({ quota, compact = false }) {
  if (!quota) return null
  const exceeded = quota.exceeded || (quota.blocked ? 'blocked' : null)
  const showNotice = Boolean(quota.blocked || quota.exceeded)
  const noticeText = quota.message || EXCEEDED_FALLBACK[exceeded] || EXCEEDED_FALLBACK.blocked
  return (
    <div className={cx('flex flex-col', compact ? 'gap-3' : 'gap-5')}>
      <UsageRow label="סשן נוכחי (5 שעות)" window={quota.session} compact={compact} />
      <UsageRow label="שבוע נוכחי" window={quota.week} compact={compact} />
      {showNotice && <Notice tone={exceeded === 'blocked' ? 'error' : 'warning'}>{noticeText}</Notice>}
    </div>
  )
}
