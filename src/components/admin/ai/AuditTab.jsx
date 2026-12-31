'use client'

import { useEffect, useState } from 'react'
import Button from '@/components/ui/Button'
import { cardClasses } from '@/components/ui/Card'
import Pager from '@/components/ui/Pager'
import RelativeTime from '@/components/ui/RelativeTime'
import SearchField from '@/components/ui/SearchField'
import SelectMenu from '@/components/ui/SelectMenu'
import Skeleton from '@/components/ui/Skeleton'
import LoadError from '@/components/admin/list/LoadError'
import { formatNumber } from '@/lib/adminTerms'
import { AUDIT_ACTION_LABELS, auditSummary } from '@/lib/ai/adminFormat'
import AiTable from './AiTable'
import { loadAudit } from './aiAdminApi'

const LOAD_FAILED = 'לא הצלחנו לטעון את היומן.'
const ACTION_OPTIONS = Object.entries(AUDIT_ACTION_LABELS).map(([value, label]) => ({ value, label }))

/**
 * לשונית "יומן": כל הפעולות במערכת ה-AI (שיחות, אישורי GitHub, שינויי הגדרות ומכסות), מהחדש לישן, עם סינון לפי
 * סוג פעולה ולפי שם משתמש, ועימוד. היומן לקריאה בלבד — אין בו מחיקה.
 */
export default function AuditTab() {
  const [filters, setFilters] = useState({ action: '', user: '' })
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let cancelled = false
    loadAudit({ page, ...filters })
      .then((json) => { if (!cancelled) { setData(json); setError(null) } })
      .catch((err) => { if (!cancelled) { setError(err); setData(null) } })
    return () => { cancelled = true }
  }, [filters, page, reloadKey])

  const update = (key, value) => {
    setData(null)
    setPage(1)
    setFilters((f) => ({ ...f, [key]: value || '' }))
  }
  const reload = () => { setData(null); setError(null); setReloadKey((k) => k + 1) }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 items-end gap-3 sm:flex sm:flex-wrap" role="group" aria-label="סינון היומן">
        <SelectMenu label="פעולה" options={ACTION_OPTIONS} value={filters.action} onChange={(v) => update('action', v)}
          allLabel="הכול" placeholder="הכול" className="w-full sm:w-56" />
        <SearchField label="משתמש" value={filters.user} onSearch={(v) => update('user', v.trim())} placeholder="חיפוש לפי שם" className="w-full sm:w-64" />
        <Button variant="text" size="sm" icon="refresh" onClick={reload} className="justify-self-start">רענן</Button>
        {data && <p className="text-body-sm tabular-nums text-on-surface-variant sm:ms-auto">{formatNumber(data.total)} רשומות</p>}
      </div>

      {error ? (
        <LoadError error={error} title={LOAD_FAILED} onRetry={reload} />
      ) : !data ? (
        <div className={cardClasses({ className: 'flex flex-col gap-3 p-4' })} aria-busy="true" aria-label="טוען">
          {[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-10" />)}
        </div>
      ) : (
        <div className={cardClasses({ padding: 'sm' })}>
          <AiTable
            caption="יומן הפעולות של מערכת ה-AI"
            rowKey={(e) => e.id}
            rows={data.entries}
            emptyText={filters.action || filters.user ? 'אין רשומות שמתאימות לסינון.' : 'היומן ריק.'}
            columns={[
              { key: 'createdAt', label: 'מתי', className: 'whitespace-nowrap', render: (e) => <RelativeTime date={e.createdAt} /> },
              { key: 'userName', label: 'משתמש', render: (e) => (e.userName ? <bdi>{e.userName}</bdi> : '—') },
              { key: 'action', label: 'פעולה', className: 'whitespace-nowrap', render: (e) => AUDIT_ACTION_LABELS[e.action] || e.action },
              { key: 'details', label: 'פרטים', className: 'min-w-64 whitespace-normal', render: (e) => <span className="text-body-sm text-on-surface-variant">{auditSummary(e) || '—'}</span> },
            ]}
          />
        </div>
      )}

      {data && data.pageCount > 1 && <Pager page={data.page} pageCount={data.pageCount} onChange={(p) => { setData(null); setPage(p) }} label="עמודי היומן" />}
    </div>
  )
}
