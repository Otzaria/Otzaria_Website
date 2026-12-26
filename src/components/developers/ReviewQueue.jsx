'use client'

import { useMemo } from 'react'
import Badge from '@/components/ui/Badge'
import Chip from '@/components/ui/Chip'
import EmptyState from '@/components/ui/EmptyState'
import Ltr from '@/components/ui/Ltr'
import SearchField from '@/components/ui/SearchField'
import SegmentedControl from '@/components/ui/SegmentedControl'
import SelectMenu from '@/components/ui/SelectMenu'
import { WAITING_ON, countWaiting, groupByMaintainer } from '@/lib/devhub/prWaiting'
import { matchesItem, repoOptions, sortItems, sortOptions, valueOptions } from '@/lib/devhub/listFilters'
import { PROJECT_AREAS } from '@/lib/devhub/projectFields'
import { INFERRED_LABEL } from '@/lib/devhub/catalog'
import PrCard from './PrCard'
import RepoName from './RepoName'
import { useUrlState } from './useUrlState'

const SORTS = sortOptions(['idle', 'age', 'updated'])
const VIEWS = [{ value: 'repo', label: 'לפי מאגר' }, { value: 'maintainer', label: 'לפי מתחזק' }]

function Group({ title, rows, names }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="flex flex-wrap items-center gap-2 text-title-md text-on-surface">{title} <Badge>{rows.length}</Badge></h2>
      <ul className="flex flex-col gap-3">{rows.map((pr) => <PrCard key={`${pr.repo}#${pr.number}`} pr={pr} names={names} />)}</ul>
    </section>
  )
}

/**
 * תור הסקירה: ה-PR הפתוחים, מסווגים לפי על מי הם מחכים (prWaiting.classify), בתצוגה לפי מאגר או לפי מתחזק.
 * סינון: מאגר, תחום (התחום של המאגר בקטלוג), על מי מחכים (מצב), בדיקות שלא רצו; חיפוש ומיון.
 * בתצוגה לפי מתחזק — רק PR שמחכים למתחזק או מוכנים למיזוג; מתחזק משוער מסומן "לפי פעילות, לא רשמי".
 * @param {{ rows: object[], names?: Record<string,string>, maintainersByRepo?: Record<string,string[]> }} props
 */
export default function ReviewQueue({ rows, names = {}, maintainersByRepo = {} }) {
  const [view, setView] = useUrlState('view', 'repo', { allowed: VIEWS.map((o) => o.value) })
  const [q, setQ] = useUrlState('q', '')
  const [repo, setRepo] = useUrlState('repo', null)
  const [area, setArea] = useUrlState('area', null)
  const [waiting, setWaiting] = useUrlState('waiting', null)
  const [automated, setAutomated] = useUrlState('automated', false)
  const [ciDidNotRun, setCiDidNotRun] = useUrlState('ci', false)
  const [sort, setSort] = useUrlState('sort', 'idle', { allowed: SORTS.map((o) => o.value) })

  const counts = useMemo(() => countWaiting(rows), [rows])
  const repos = useMemo(() => repoOptions(rows, names), [rows, names])
  const areas = useMemo(() => valueOptions(rows, 'area', { order: PROJECT_AREAS }), [rows])
  const shown = useMemo(() => sortItems(rows.filter((r) =>
    (automated || !r.automated)
    && (!repo || r.repo === repo)
    && (!area || r.area === area)
    && (!waiting || r.waitingOn === waiting)
    && (!ciDidNotRun || r.ciDidNotRun)
    && matchesItem(r, q, names)), sort), [rows, automated, repo, area, waiting, ciDidNotRun, q, sort, names])

  const byRepo = useMemo(() => {
    const m = new Map()
    for (const r of shown) m.set(r.repo, [...(m.get(r.repo) || []), r])
    return [...m]
  }, [shown])
  const byMaintainer = useMemo(() => groupByMaintainer(shown, maintainersByRepo), [shown, maintainersByRepo])

  return (
    <section className="flex flex-col gap-4" aria-label="תור הסקירה">
      <div className="flex flex-col gap-3 md:flex-row md:items-end">
        <SearchField label="חיפוש PR" value={q} onSearch={setQ} placeholder="כותרת, מאגר, כותב, תווית או מספר" className="md:flex-1" />
        <SelectMenu label="מאגר" options={repos} value={repo} onChange={(v) => setRepo(v || null)} allLabel="כל המאגרים" />
        {areas.length > 1 && <SelectMenu label="תחום" options={areas} value={area} onChange={(v) => setArea(v || null)} allLabel="כל התחומים" />}
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2.5" role="group" aria-label="ממתין ל">
        {Object.entries(WAITING_ON).map(([key, w]) => (
          <Chip key={key} selected={waiting === key} onClick={() => setWaiting(waiting === key ? null : key)} count={counts[key]}>{w.label}</Chip>
        ))}
        <Chip selected={ciDidNotRun} onClick={() => setCiDidNotRun((v) => !v)} icon="warning">הבדיקות המלאות לא רצו</Chip>
        <Chip selected={automated} onClick={() => setAutomated((v) => !v)} icon="smart_toy">כולל PR אוטומטיים</Chip>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <SegmentedControl label="תצוגה" options={VIEWS} value={view} onChange={setView} />
        <SelectMenu label="מיון" hideLabel variant="quiet" icon="sort_by_alpha" options={SORTS} value={sort} onChange={(v) => setSort(v || 'idle')} className="ms-auto" />
      </div>
      <p role="status" className="text-body-sm text-on-surface-variant">{shown.length === 1 ? 'PR אחד' : `${shown.length} PR`}</p>

      {!shown.length ? (
        <EmptyState icon="rate_review" title={rows.length ? 'אין PR שמתאימים לסינון' : 'אין PR פתוחים'} />
      ) : view === 'repo' ? (
        byRepo.map(([name, list]) => <Group key={name} title={<RepoName repo={name} names={names} />} rows={list} names={names} />)
      ) : byMaintainer.length ? (
        byMaintainer.map((g) => (
          <Group
            key={`${g.maintainer}|${g.unconfirmed}`}
            title={g.maintainer ? (
              <span className="flex flex-wrap items-center gap-2"><Ltr>{g.maintainer}</Ltr>{g.unconfirmed && <Badge tone="warning">{INFERRED_LABEL}</Badge>}</span>
            ) : 'אין סוקר ידוע'}
            rows={g.rows}
            names={names}
          />
        ))
      ) : (
        <EmptyState icon="rate_review" title="אין PR שמחכים למתחזק" description="בתצוגה לפי מתחזק מוצגים רק PR שמחכים לסקירה או מוכנים למיזוג." />
      )}
    </section>
  )
}
