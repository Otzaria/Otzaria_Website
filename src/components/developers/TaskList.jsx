'use client'

import { useMemo } from 'react'
import Chip from '@/components/ui/Chip'
import EmptyState from '@/components/ui/EmptyState'
import Notice from '@/components/ui/Notice'
import SearchField from '@/components/ui/SearchField'
import SelectMenu from '@/components/ui/SelectMenu'
import { filterItems, repoOptions, sortItems, sortOptions, valueOptions } from '@/lib/devhub/listFilters'
import { PRIORITIES, PROJECT_AREAS, PROJECT_STATUSES, priorityLabel } from '@/lib/devhub/projectFields'
import IssueCard from './IssueCard'
import { useHebrewLabel } from './LabelName'
import { useUrlState } from './useUrlState'

const SORTS = sortOptions(['updated', 'created', 'oldest', 'comments', 'priority'])

/**
 * רשימת issues עם חיפוש עברי, סינון לפי מאגר, תחום, עדיפות, מצב (Status בלוח העבודה) ותווית, ומיון —
 * לשונית "משימות פתוחות", "המשימות שלי" ותצוגת המתחזק. בוררי תחום/עדיפות/מצב מוצגים רק כשיש להם ערכים.
 * @param {{ tasks: object[], names?: Record<string,string>, labels?: string[], truncated?: boolean, emptyText?: string, searchLabel?: string }} props
 */
export default function TaskList({ tasks, names = {}, labels = [], truncated = false, emptyText = 'אין כרגע משימות פתוחות.', searchLabel = 'חיפוש משימה' }) {
  const heLabel = useHebrewLabel()
  const [q, setQ] = useUrlState('q', '')
  const [repo, setRepo] = useUrlState('repo', null)
  const [area, setArea] = useUrlState('area', null)
  const [priority, setPriority] = useUrlState('priority', null)
  const [status, setStatus] = useUrlState('status', null)
  const [label, setLabel] = useUrlState('label', null)
  const [sort, setSort] = useUrlState('sort', 'updated', { allowed: SORTS.map((o) => o.value) })
  const repos = useMemo(() => repoOptions(tasks, names), [tasks, names])
  const areas = useMemo(() => valueOptions(tasks, 'area', { order: PROJECT_AREAS }), [tasks])
  const priorities = useMemo(() => valueOptions(tasks, 'priority', { order: PRIORITIES.map((p) => p.value), labelOf: priorityLabel, noneLabel: 'בלי עדיפות' }), [tasks])
  const statuses = useMemo(() => valueOptions(tasks, 'status', { order: PROJECT_STATUSES, noneLabel: 'לא בלוח העבודה' }), [tasks])
  const shown = useMemo(
    () => sortItems(filterItems(tasks, { repo, area, priority, status, label, q }, names), sort),
    [tasks, repo, area, priority, status, label, q, sort, names]
  )
  // בורר עם ערך אחד בלבד ("בלי ערך") לא עוזר — לא מוצג
  const useful = (opts) => opts.some((o) => o.value !== 'none')

  return (
    <section className="flex flex-col gap-4" aria-label="רשימת משימות">
      {truncated && <Notice tone="warning" role={null}>מוצגות רק התוצאות הראשונות מ-GitHub. לרשימה המלאה השתמשו בקישור ל-GitHub.</Notice>}
      <div className="flex flex-col gap-3 md:flex-row md:items-end">
        <SearchField label={searchLabel} value={q} onSearch={setQ} placeholder="כותרת, מאגר, תווית או מספר" className="md:flex-1" />
        <SelectMenu label="מאגר" options={repos} value={repo} onChange={(v) => setRepo(v || null)} allLabel="כל המאגרים" searchable={repos.length > 8} />
      </div>
      {(useful(areas) || useful(priorities) || useful(statuses)) && (
        <div className="flex flex-wrap items-end gap-3">
          {useful(areas) && <SelectMenu label="תחום" options={areas} value={area} onChange={(v) => setArea(v || null)} allLabel="כל התחומים" />}
          {useful(priorities) && <SelectMenu label="עדיפות" options={priorities} value={priority} onChange={(v) => setPriority(v || null)} allLabel="כל העדיפויות" />}
          {useful(statuses) && <SelectMenu label="מצב" options={statuses} value={status} onChange={(v) => setStatus(v || null)} allLabel="כל המצבים" />}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2.5">
        {labels.map((l) => (
          <Chip key={l} selected={label === l} onClick={() => setLabel(label === l ? null : l)} count={tasks.filter((t) => t.labels.includes(l)).length} title={l}>{heLabel(l) ?? l}</Chip>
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
