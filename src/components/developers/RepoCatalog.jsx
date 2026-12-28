'use client'

import { useMemo } from 'react'
import Chip from '@/components/ui/Chip'
import EmptyState from '@/components/ui/EmptyState'
import SearchField from '@/components/ui/SearchField'
import SelectMenu from '@/components/ui/SelectMenu'
import { REPO_SORTS, facetOptions, filterRepos, sortRepos } from '@/lib/devhub/catalog'
import RepoCard from './RepoCard'
import { useUrlState } from './useUrlState'

/**
 * קטלוג המאגרים: חיפוש עברי (heNormalize), סינון לפי תחום/טכנולוגיה/מתאים למתחילים, הצגת Fork ומיון.
 * כל הסינון בצד הלקוח — הקטלוג קטן (עשרות מאגרים) ומגיע מקובץ סטטי.
 * @param {{ repos: object[] }} props
 */
export default function RepoCatalog({ repos }) {
  const [q, setQ] = useUrlState('q', '')
  const [area, setArea] = useUrlState('area', null)
  const [technology, setTechnology] = useUrlState('technology', null)
  const [newcomer, setNewcomer] = useUrlState('newcomer', false)
  const [includeForks, setIncludeForks] = useUrlState('forks', false)
  const [sort, setSort] = useUrlState('sort', 'name', { allowed: REPO_SORTS.map((o) => o.value) })

  const base = useMemo(() => (includeForks ? repos : repos.filter((r) => r.kind !== 'Fork')), [repos, includeForks])
  const areaOptions = useMemo(() => facetOptions(base, 'area'), [base])
  const techOptions = useMemo(() => facetOptions(base, 'technology'), [base])
  const shown = useMemo(
    () => sortRepos(filterRepos(repos, { q, area, technology, newcomer, includeForks }), sort),
    [repos, q, area, technology, newcomer, includeForks, sort]
  )
  const forks = repos.length - repos.filter((r) => r.kind !== 'Fork').length
  const filtered = q || area || technology || newcomer

  const clear = () => { setQ(''); setArea(null); setTechnology(null); setNewcomer(false) }

  return (
    <section aria-labelledby="repo-catalog-heading" className="flex flex-col gap-4">
      <h2 id="repo-catalog-heading" className="sr-only">קטלוג המאגרים</h2>
      <div className="flex flex-col gap-3 md:flex-row md:items-end">
        <SearchField label="חיפוש מאגר" value={q} onSearch={setQ} placeholder="שם, תיאור, טכנולוגיה או מתחזק" className="md:flex-1" />
        <SelectMenu label="תחום" options={areaOptions} value={area} onChange={(v) => setArea(v || null)} allLabel="כל התחומים" />
        <SelectMenu label="טכנולוגיה" options={techOptions} value={technology} onChange={(v) => setTechnology(v || null)} allLabel="כל הטכנולוגיות" />
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2.5">
        <Chip selected={newcomer} onClick={() => setNewcomer((v) => !v)} icon="waving_hand">מתאים למתחילים</Chip>
        <Chip selected={includeForks} onClick={() => setIncludeForks((v) => !v)} count={forks}>הצג גם Fork</Chip>
        <SelectMenu
          label="מיון"
          hideLabel
          variant="quiet"
          icon="sort_by_alpha"
          options={REPO_SORTS}
          value={sort}
          onChange={(v) => setSort(v || 'name')}
          className="ms-auto"
        />
      </div>
      <p role="status" className="text-body-sm text-on-surface-variant">
        {shown.length === 1 ? 'מאגר אחד' : `${shown.length} מאגרים`}
      </p>
      {shown.length ? (
        <ul className="grid gap-4 md:grid-cols-2">
          {shown.map((r) => <RepoCard key={r.repo} repo={r} />)}
        </ul>
      ) : (
        <EmptyState
          icon="search_off"
          title="לא נמצאו מאגרים"
          description={filtered ? 'נסו חיפוש אחר או נקו את הסינון.' : 'אין מאגרים להצגה.'}
          actions={filtered ? <Chip onClick={clear} icon="filter_alt_off">ניקוי הסינון</Chip> : null}
        />
      )}
    </section>
  )
}
