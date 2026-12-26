'use client'

import { useId, useState } from 'react'
import Button from '@/components/ui/Button'
import { cardClasses } from '@/components/ui/Card'
import Notice from '@/components/ui/Notice'
import RelativeTime from '@/components/ui/RelativeTime'
import { testConnection } from './aiAdminApi'

/**
 * "בדיקת חיבור": שליפת מודל ברירת המחדל במפתח הנוכחי, בשרת. מציג את התוצאה האחרונה שנשמרה (גם מבדיקה קודמת),
 * עם ההודעה בעברית מהשרת ומתי נבדק.
 * @param {{ lastCheck: { ok: boolean|null, at: string|null, message: string|null } | null, onChecked: (settings: any) => void }} props
 */
export default function ConnectionCheck({ lastCheck, onChecked }) {
  const id = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const run = async () => {
    setBusy(true)
    setError(null)
    try {
      const data = await testConnection()
      onChecked(data.settings)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const has = lastCheck && lastCheck.ok !== null && lastCheck.at
  return (
    <section aria-labelledby={`${id}-title`} className={cardClasses({ padding: 'md', className: 'flex flex-col gap-3' })}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={`${id}-title`} className="text-title-md text-on-surface">בדיקת חיבור</h2>
        <Button variant="tonal" size="sm" icon="wifi" onClick={run} loading={busy}>{busy ? 'בודק…' : 'בדיקת חיבור'}</Button>
      </div>
      <div aria-live="polite">
        {error ? (
          <Notice tone="error" role="alert">{error}</Notice>
        ) : has ? (
          <Notice tone={lastCheck.ok ? 'info' : 'error'} title={lastCheck.ok ? 'החיבור תקין' : 'החיבור נכשל'}>
            {lastCheck.message} <span className="text-on-surface-variant">(<RelativeTime date={lastCheck.at} prefix="נבדק" />)</span>
          </Notice>
        ) : (
          <p className="text-body-sm text-on-surface-variant">עוד לא נבדק. הבדיקה פונה ל-Anthropic עם המפתח הנוכחי ומוודאת שמודל ברירת המחדל זמין.</p>
        )}
      </div>
    </section>
  )
}
