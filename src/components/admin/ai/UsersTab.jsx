'use client'

import { useEffect, useState } from 'react'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import { cardClasses } from '@/components/ui/Card'
import EmptyState from '@/components/ui/EmptyState'
import Ltr from '@/components/ui/Ltr'
import RelativeTime from '@/components/ui/RelativeTime'
import Skeleton from '@/components/ui/Skeleton'
import LoadError from '@/components/admin/list/LoadError'
import { formatUsd } from '@/lib/ai/adminFormat'
import AiTable from './AiTable'
import QuotaBar from './QuotaBar'
import UserLimitDialog from './UserLimitDialog'
import { loadUsers } from './aiAdminApi'

const LOAD_FAILED = 'לא הצלחנו לטעון את רשימת המשתמשים.'

/** "ברירת מחדל" או הסכום האישי */
function LimitText({ own, effective }) {
  return own === null ? <span className="text-on-surface-variant">ברירת מחדל (<Ltr>{formatUsd(effective)}</Ltr>)</span> : <Ltr>{formatUsd(own)}</Ltr>
}

/**
 * לשונית "משתמשים ומכסות": כל מי שיש לו גישה לצ'אט (מנהל כללי / מפתח), עם פסי ניצול כמו /usage של Claude
 * (סשן נוכחי — 5 שעות, שבוע נוכחי), המכסות (אישיות או ברירת מחדל), עלות החודש ופעילות אחרונה. "עריכה" — חלון מכסות.
 */
export default function UsersTab() {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [editing, setEditing] = useState(null)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    let cancelled = false
    loadUsers()
      .then((json) => { if (!cancelled) { setData(json); setError(null); setNow(Date.now()) } })
      .catch((err) => { if (!cancelled) { setError(err); setData(null) } })
    return () => { cancelled = true }
  }, [reloadKey])

  const reload = () => { setData(null); setError(null); setReloadKey((k) => k + 1) }
  const onSaved = (row) => {
    setEditing(null)
    if (row) setData((d) => ({ ...d, users: d.users.map((u) => (u.id === row.id ? row : u)) }))
    else reload()
  }

  if (error) return <LoadError error={error} title={LOAD_FAILED} onRetry={reload} />
  if (!data) {
    return (
      <div className={cardClasses({ className: 'flex flex-col gap-4 p-4' })} aria-busy="true" aria-label="טוען">
        {[0, 1, 2].map((i) => <Skeleton key={i} className="h-16" />)}
      </div>
    )
  }
  if (!data.users.length) return <EmptyState icon="group" title="אין משתמשים עם גישה ל-AI" description="הגישה ניתנת לתפקידים מנהל כללי ומפתח, במסך המשתמשים." />

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-body-sm text-on-surface-variant">
          ברירות המחדל: סשן <Ltr>{formatUsd(data.defaults.sessionLimitUsd)}</Ltr> · שבוע <Ltr>{formatUsd(data.defaults.weeklyLimitUsd)}</Ltr> (בלשונית &quot;כללי&quot;).
          המשתמשים רואים אחוזים בלבד.
        </p>
        <Button variant="text" size="sm" icon="refresh" onClick={reload}>רענן</Button>
      </div>
      <div className={cardClasses({ padding: 'sm' })}>
        <AiTable
          caption="משתמשי ה-AI ומכסותיהם"
          rowKey={(u) => u.id}
          rows={data.users}
          columns={[
            {
              key: 'name',
              label: 'משתמש',
              render: (u) => (
                <span className="flex flex-col gap-1">
                  <bdi className="text-body-md text-on-surface">{u.name}</bdi>
                  <span className="flex flex-wrap gap-1">
                    {u.roles.map((r) => <Badge key={r}>{r}</Badge>)}
                    {u.overrides.blocked && <Badge tone="error" icon="block">חסום</Badge>}
                  </span>
                  {u.overrides.note && <span className="max-w-56 truncate text-body-sm text-on-surface-variant" title={u.overrides.note}>{u.overrides.note}</span>}
                </span>
              ),
            },
            { key: 'session', label: 'סשן נוכחי (5 שעות)', render: (u) => <QuotaBar compact title="סשן" bar={u.quota.session} now={now} /> },
            { key: 'week', label: 'שבוע נוכחי', render: (u) => <QuotaBar compact title="שבוע" bar={u.quota.week} now={now} /> },
            {
              key: 'limits',
              label: 'מכסות',
              render: (u) => (
                <span className="flex flex-col text-body-sm">
                  <span>סשן: <LimitText own={u.overrides.sessionLimitUsd} effective={u.effective.sessionLimitUsd} /></span>
                  <span>שבוע: <LimitText own={u.overrides.weeklyLimitUsd} effective={u.effective.weeklyLimitUsd} /></span>
                </span>
              ),
            },
            { key: 'month', label: 'החודש', align: 'end', render: (u) => <Ltr>{formatUsd(u.month.costUsd)}</Ltr> },
            { key: 'last', label: 'פעילות אחרונה', render: (u) => (u.lastActivityAt ? <RelativeTime date={u.lastActivityAt} /> : <span className="text-on-surface-variant">עוד לא השתמש</span>) },
            {
              key: 'edit',
              label: <span className="sr-only">פעולות</span>,
              render: (u) => <Button variant="text" size="sm" icon="edit" onClick={() => setEditing(u)} aria-label={`עריכת המכסות של ${u.name}`}>עריכה</Button>,
            },
          ]}
        />
      </div>
      {editing && <UserLimitDialog user={editing} defaults={data.defaults} onClose={() => setEditing(null)} onSaved={onSaved} />}
    </div>
  )
}
