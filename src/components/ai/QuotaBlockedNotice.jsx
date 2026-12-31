'use client'

import Notice from '@/components/ui/Notice'
import Button from '@/components/ui/Button'
import UsagePanel from './UsagePanel'

/**
 * הודעה מעל תיבת הכתיבה כששליחה נחסמה (429): code='quota' — מכסת משתמש; code='budget' — תקרה חודשית.
 * @param {{ code: 'quota' | 'budget', quota?: object, onDismiss?: () => void }} props
 */
export default function QuotaBlockedNotice({ code, quota, onDismiss }) {
  const dismiss = onDismiss && (
    <Button variant="text" size="sm" iconOnly icon="close" aria-label="סגירה" onClick={onDismiss} />
  )
  if (code === 'budget') {
    return (
      <Notice tone="error" title="תקרת התקציב החודשית של הצ'אט נוצלה" role="alert" action={dismiss}>
        אפשר לפנות למנהל המערכת
      </Notice>
    )
  }
  return (
    <Notice tone="warning" title="הגעת למכסת השימוש" action={dismiss}>
      {quota?.message && <p className="mb-3">{quota.message}</p>}
      {quota && <UsagePanel quota={{ ...quota, message: null, blocked: false, exceeded: null }} compact />}
    </Notice>
  )
}
