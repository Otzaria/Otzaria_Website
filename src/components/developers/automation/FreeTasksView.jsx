'use client'

import { useState } from 'react'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import EmptyState from '@/components/ui/EmptyState'
import Ltr from '@/components/ui/Ltr'
import ExternalLink from '@/components/developers/ExternalLink'
import { priorityLabel } from '@/lib/devhub/projectFields'
import TakeTaskButton from './TakeTaskButton'

const EXCLUDED_LABELS = { assigned: 'כבר משויכים', 'has-open-pr': 'עם PR פתוח', closed: 'סגורים', 'repo-not-active': 'במאגרים לא פעילים', 'not-issue': 'לא issues' }

function Owner({ owner }) {
  if (!owner) return null
  return (
    <p className="text-label-sm text-on-surface-variant">
      אחראי ניתוב{owner.queueHe ? ` (${owner.queueHe}` : ''}{owner.source === 'queue' && owner.queue ? <>, <Ltr>route:{owner.queue}</Ltr></> : ''}{owner.queueHe ? ')' : ''}: {owner.owners.length ? <Ltr>{owner.owners.join(', ')}</Ltr> : 'טרם הוגדרו בעלים לתור'}{owner.inferred ? ' — לפי פעילות, לא רשמי' : owner.source === 'area' ? ' — לפי תחום' : ''}
    </p>
  )
}

function Row({ row, onChanged }) {
  return (
    <li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 flex flex-col gap-1">
        <ExternalLink href={row.url}>{row.title}</ExternalLink>
        <p className="text-label-sm text-on-surface-variant">{row.repoHe || row.repo} · <Ltr>{row.key}</Ltr> · {row.reasons.join(', ')}</p>
        <div className="flex flex-wrap gap-1.5">
          {row.priority && <Badge tone="warning" size="sm">עדיפות: {priorityLabel(row.priority)}</Badge>}
          {row.area && <Badge size="sm">{row.area}</Badge>}
          {row.pendingClaims.length > 0 && <Badge tone="info" size="sm">{row.pendingClaims.length === 1 ? 'בקשה אחת ממתינה לאישור' : `${row.pendingClaims.length} בקשות ממתינות לאישור`}</Badge>}
        </div>
        <Owner owner={row.routingOwner} />
        <p className="text-label-sm text-on-surface-variant">מפתח מבצע: {row.developers?.length ? <Ltr>{row.developers.join(', ')}</Ltr> : 'אין (פנויה)'}</p>
      </div>
      <TakeTaskButton repo={row.repo} number={row.number} action={row.action} onChanged={onChanged} />
    </li>
  )
}

// כמה שורות מוצגות בכל קבוצה בפתיחה ובכל "הצגת עוד" (כל השורות יחד — אלפי כפתורים בדף אחד)
const PAGE_SIZE = 20

function Group({ group: g, onChanged }) {
  const [limit, setLimit] = useState(PAGE_SIZE)
  const hidden = g.rows.length - limit
  return (
    <section aria-labelledby={`free-${g.id}`} className="flex flex-col gap-1">
      <h2 id={`free-${g.id}`} className="text-title-sm text-on-surface">{g.he} <span className="text-on-surface-variant">({g.count})</span></h2>
      <p className="text-label-sm text-on-surface-variant">{g.hint}</p>
      {g.count > 0 && <ul className="divide-y divide-outline-variant">{g.rows.slice(0, limit).map((r) => <Row key={r.key} row={r} onChanged={onChanged} />)}</ul>}
      {hidden > 0 && <div><Button variant="tonal" size="sm" onClick={() => setLimit(limit + PAGE_SIZE)} aria-label={`הצגת עוד ${Math.min(PAGE_SIZE, hidden)}: ${g.he}`}>הצגת עוד {Math.min(PAGE_SIZE, hidden)}</Button></div>}
    </section>
  )
}

/**
 * משימות פנויות (§32), בשש קבוצות, 20 שורות בכל קבוצה והשאר בלחיצה. אחראי הניתוב מוצג בנפרד מהמפתח ואינו מוציא את המשימה מהרשימה.
 * @param {{ model: ReturnType<typeof import('@/lib/devhub/automation/freeTasks').buildFreeTasksModel>, onChanged?: () => void, filtered?: boolean }} props
 * filtered — המודל כבר מסונן (חיפוש / מאגרים): מצב ריק אומר "לא נמצאו", ולא "אין משימות".
 */
export default function FreeTasksView({ model, onChanged, filtered = false }) {
  const excluded = Object.entries(model.excluded).map(([k, n]) => `${n} ${EXCLUDED_LABELS[k] || k}`)
  return (
    <div className="flex flex-col gap-6">
      {model.total === 0 && (filtered
        ? <EmptyState tone="plain" icon="search_off" role="status" title="אין משימות פנויות שמתאימות לסינון" description="נסו חיפוש אחר, או הסירו מאגרים מהבחירה." />
        : <EmptyState tone="plain" icon="task_alt" title="אין כרגע משימות פנויות" description="כל המשימות הפתוחות כבר בטיפול, או שאינן ברות-ביצוע." />)}
      {model.groups.map((g) => <Group key={g.id} group={g} onChanged={onChanged} />)}
      {excluded.length > 0 && <p className="text-label-sm text-on-surface-variant">לא מוצגים: {excluded.join(' · ')}.</p>}
    </div>
  )
}
