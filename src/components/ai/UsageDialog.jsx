'use client'

import Dialog from '@/components/ui/Dialog'
import Loader from '@/components/ui/Loader'
import ErrorNotice from '@/components/ui/ErrorNotice'
import Button from '@/components/ui/Button'
import RefreshButton from '@/components/ui/RefreshButton'
import UsagePanel from './UsagePanel'
import { useUsage } from './useUsage'

/**
 * חלון "שימוש" — מכסת הסשן והשבוע של המשתמש. ההורה מרנדר אותו רק כשהוא פתוח.
 * @param {{ onClose: () => void }} props
 */
export default function UsageDialog({ onClose }) {
  const { quota, loading, error, refresh } = useUsage()
  return (
    <Dialog title="שימוש" onClose={onClose}>
      <div className="flex flex-col gap-4">
        {loading && !quota ? (
          <div className="flex justify-center py-6"><Loader size="md" label="טוען נתוני שימוש…" /></div>
        ) : error ? (
          <div className="flex flex-col items-start gap-3">
            <ErrorNotice text={error} className="w-full" />
            <Button variant="tonal" size="sm" onClick={refresh}>נסה שוב</Button>
          </div>
        ) : (
          <UsagePanel quota={quota} />
        )}
        <div className="flex items-center justify-between gap-3">
          <p className="text-body-sm text-on-surface-variant">המכסות אישיות ומתאפסות אוטומטית</p>
          <RefreshButton onClick={refresh} busy={loading} />
        </div>
      </div>
    </Dialog>
  )
}
