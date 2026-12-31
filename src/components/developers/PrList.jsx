'use client'

import { useMemo } from 'react'
import Button from '@/components/ui/Button'
import Chip from '@/components/ui/Chip'
import SearchField from '@/components/ui/SearchField'
import SelectMenu from '@/components/ui/SelectMenu'
import { WAITING_ON } from '@/lib/devhub/prWaiting'
import { matchesItem, repoOptions, sortItems, sortOptions, valueOptions } from '@/lib/devhub/listFilters'
import { PROJECT_AREAS } from '@/lib/devhub/projectFields'
import PrCard from './PrCard'
import { useUrlState } from './useUrlState'

const SORTS = sortOptions(['updated', 'idle', 'age'])

/**
 * רשימת PR קצרה עם חיפוש, סינון לפי מאגר, תחום (של המאגר) ומצב (על מי מחכים), ומיון — "ה-PR שלי" ו"ממתינים
 * לסקירה שלי". מסננים מוצגים רק כשיש יותר מפריט אחד.
 * @param {{ title: string, rows: object[], names?: Record<string,string>, empty: string }} props
 */
export default function PrList({ title, rows, names = {}, empty }) {
  const [q, setQ] = useUrlState('q', '')
  const [repo, setRepo] = useUrlState('repo', null)
  const [area, setArea] = useUrlState('area', null)
  const [waiting, setWaiting] = useUrlState('waiting', null)
  const [sort, setSort] = useUrlState('sort', 'updated', { allowed: SORTS.map((o) => o.value) })
  const repos = useMemo(() => repoOptions(rows, names), [rows, names])
  const areas = useMemo(() => valueOptions(rows, 'area', { order: PROJECT_AREAS }), [rows])
  const shown = useMemo(() => sortItems(rows.filter((r) => (!repo || r.repo === repo) && (!area || r.area === area)
    && (!waiting || r.waitingOn === waiting) && matchesItem(r, q, names)), sort), [rows, repo, area, waiting, q, sort, names])
  const filtered = Boolean(q || repo || area || waiting)
  const many = rows.length > 1 || filtered
  const clear = () => { setQ(''); setRepo(null); setArea(null); setWaiting(null) }

  return (
    <section className="flex flex-col gap-3" aria-label={title}>
      <h2 className="text-title-lg text-on-surface">{title}</h2>
      {many && (
        <>
          <div className="flex flex-col gap-3 md:flex-row md:items-end">
            <SearchField label={`חיפוש ב${title}`} value={q} onSearch={setQ} placeholder="כותרת, מאגר, תווית או מספר" className="md:flex-1" />
            {repos.length > 1 && <SelectMenu label="מאגר" options={repos} value={repo} onChange={(v) => setRepo(v || null)} allLabel="כל המאגרים" />}
            {areas.length > 1 && <SelectMenu label="תחום" options={areas} value={area} onChange={(v) => setArea(v || null)} allLabel="כל התחומים" />}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-2.5" role="group" aria-label="מצב">
            {Object.entries(WAITING_ON).map(([key, w]) => {
              const count = rows.filter((r) => r.waitingOn === key).length
              return count ? <Chip key={key} selected={waiting === key} onClick={() => setWaiting(waiting === key ? null : key)} count={count}>{w.label}</Chip> : null
            })}
            {filtered && <Button variant="text" size="sm" onClick={clear}>נקה סינון</Button>}
            <SelectMenu label="מיון" hideLabel variant="quiet" icon="sort_by_alpha" options={SORTS} value={sort} onChange={(v) => setSort(v || 'updated')} className="ms-auto" />
          </div>
        </>
      )}
      {shown.length ? (
        <ul className="flex flex-col gap-3">{shown.map((pr) => <PrCard key={`${pr.repo}#${pr.number}`} pr={pr} names={names} />)}</ul>
      ) : <p className="text-body-md text-on-surface-variant">{rows.length ? 'אין PR שמתאימים לסינון.' : empty}</p>}
    </section>
  )
}
