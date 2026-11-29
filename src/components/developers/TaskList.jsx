'use client'

import { useMemo, useState } from 'react'
import Chip from '@/components/ui/Chip'
import EmptyState from '@/components/ui/EmptyState'
import Notice from '@/components/ui/Notice'
import SearchField from '@/components/ui/SearchField'
import SelectMenu from '@/components/ui/SelectMenu'
import { matchesItem, repoOptions, sortItems, sortOptions } from '@/lib/devhub/listFilters'
import IssueCard from './IssueCard'

const SORTS = sortOptions(['updated', 'created', 'oldest', 'comments'])

/**
 * רשימת issues עם חיפוש עברי, סינון לפי מאגר ותווית, ומיון — לשונית "משימות פתוחות" (ו"המשימות שלי").
 * @param {{ tasks: object[], names?: Record<string,string>, labels?: string[], truncated?: boolean, emptyText?: string, searchLabel?: string }} props
 */
export default function TaskList({ tasks, names = {}, labels = [], truncated = false, emptyText = 'אין כרגע משימות פתוחות.', searchLabel = 'חיפוש משימה' }) {
  const [q, setQ] = useState('')
  const [repo, setRepo] = useState(null)
  const [label, setLabel] = useState(null)
  const [sort, setSort] = useState('updated')
  const repos = useMemo(() => repoOptions(tasks, names), [tasks, names])
  const shown = useMemo(
    () => sortItems(tasks.filter((t) => (!repo || t.repo === repo) && (!label || t.labels.includes(label)) && matchesItem(t, q, names)), sort),
    [tasks, repo, label, q, sort, names]
  )

  return (
    <section className="flex flex-col gap-4" aria-label="רשימת משימות">
      {truncated && <Notice tone="warning" role={null}>מוצגות רק התוצאות הראשונות מ-GitHub. צמצמו לפי מאגר כדי לראות הכול.</Notice>}
      <div className="flex flex-col gap-3 md:flex-row md:items-end">
        <SearchField label={searchLabel} value={q} onSearch={setQ} placeholder="כותרת, מאגר, תווית או מספר" className="md:flex-1" />
        <SelectMenu label="מאגר" options={repos} value={repo} onChange={(v) => setRepo(v || null)} allLabel="כל המאגרים" searchable={repos.length > 8} />
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2.5">
        {labels.map((l) => (
          <Chip key={l} selected={label === l} onClick={() => setLabel(label === l ? null : l)} count={tasks.filter((t) => t.labels.includes(l)).length}>{l}</Chip>
        ))}
        <SelectMenu label="מיון" hideLabel variant="quiet" icon="sort_by_alpha" options={SORTS} value={sort} onChange={(v) => setSort(v || 'updated')} className="ms-auto" />
      </div>
      <p role="status" className="text-body-sm text-on-surface-variant">{shown.length === 1 ? 'משימה אחת' : `${shown.length} משימות`}</p>
      {shown.length ? (
        <ul className="flex flex-col gap-3">{shown.map((t) => <IssueCard key={`${t.repo}#${t.number}`} issue={t} names={names} />)}</ul>
      ) : (
        <EmptyState icon="task_alt" title={tasks.length ? 'אין משימות שמתאימות לסינון' : emptyText} />
      )}
    </section>
  )
}
