'use client'

import { useMemo, useState } from 'react'
import Badge from '@/components/ui/Badge'
import Card from '@/components/ui/Card'
import Chip from '@/components/ui/Chip'
import EmptyState from '@/components/ui/EmptyState'
import Ltr from '@/components/ui/Ltr'
import SearchField from '@/components/ui/SearchField'
import SelectMenu from '@/components/ui/SelectMenu'
import { BASIS_LABELS, EVIDENCE_STATUS } from '@/lib/devhub/resolvedQueue'
import { matchesItem, sortItems, sortOptions } from '@/lib/devhub/listFilters'
import ExternalLink from './ExternalLink'
import { useUrlState } from './useUrlState'

const SORTS = sortOptions(['updated', 'oldest'])
const REL = { yes: 'בגרסה', no: 'לא בגרסה', unknown: 'לא ידוע' }

/**
 * issues פתוחים עם PR מקושר: האם ה-PR הסוגר מוזג, והאם המיזוג בגרסה האחרונה שפורסמה — והצעה מה לעשות.
 * קריאה בלבד: הסגירה / בקשת האימות נעשות ב-GitHub.
 * @param {{ rows: object[], release: {tag:string, url:string}|null }} props
 */
export default function ResolvedQueue({ rows, release = null, releases = null }) {
  const [q, setQ] = useUrlState('q', '')
  const [status, setStatus] = useUrlState('status', null)
  const [repo, setRepo] = useState(null)
  const repoOptions = useMemo(() => [...new Set(rows.map((r) => r.repo).filter(Boolean))].sort().map((r) => ({ value: r, label: r })), [rows])
  const [sort, setSort] = useUrlState('sort', 'updated', { allowed: SORTS.map((o) => o.value) })
  const counts = useMemo(() => rows.reduce((a, r) => ({ ...a, [r.status]: (a[r.status] || 0) + 1 }), {}), [rows])
  const shown = useMemo(() => sortItems(rows.filter((r) => (!status || r.status === status) && (!repo || r.repo === repo) && matchesItem(r, q)), sort), [rows, status, repo, q, sort])

  return (
    <section className="flex flex-col gap-4" aria-label="אימות פתרונות">
      <h2 className="sr-only">issues עם PR מקושר</h2>
      {releases ? <SelectMenu label="מאגר" options={repoOptions} value={repo} onChange={(v) => setRepo(v || null)} allLabel="כל המאגרים" /> : <p className="text-body-sm text-on-surface-variant">
        הגרסה האחרונה שפורסמה: {release ? <ExternalLink href={release.url}><Ltr>{release.tag}</Ltr></ExternalLink> : 'לא נמצאה'}
      </p>}
      <SearchField label="חיפוש issue" value={q} onSearch={setQ} placeholder="כותרת או מספר" />
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2.5" role="group" aria-label="מצב הראיות">
        {Object.entries(EVIDENCE_STATUS).map(([key, s]) => (
          <Chip key={key} selected={status === key} onClick={() => setStatus(status === key ? null : key)} count={counts[key] || 0}>{s.label}</Chip>
        ))}
        <SelectMenu label="מיון" hideLabel variant="quiet" icon="sort_by_alpha" options={SORTS} value={sort} onChange={(v) => setSort(v || 'updated')} className="ms-auto" />
      </div>
      <p role="status" className="text-body-sm text-on-surface-variant">{shown.length === 1 ? 'issue אחד' : `${shown.length} issues`}</p>
      {shown.length ? (
        <ul className="flex flex-col gap-3">
          {shown.map((r) => (
            <Card as="li" key={r.repo + '#' + r.number} tone="raised" padding="sm" className="flex flex-col gap-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h3 className="min-w-0 text-title-sm text-on-surface"><ExternalLink href={r.url}>{r.title}</ExternalLink> <Ltr>{r.repo}#{r.number}</Ltr></h3>
                <Badge tone={EVIDENCE_STATUS[r.status]?.tone}>{EVIDENCE_STATUS[r.status]?.label}</Badge>
              </div>
              <p className="text-body-md text-on-surface">{r.suggestion}</p>
              {releases && <p className="text-body-sm text-on-surface-variant">גרסה אחרונה במאגר: {releases[r.repo] ? <ExternalLink href={releases[r.repo].url}><Ltr>{releases[r.repo].tag}</Ltr></ExternalLink> : 'לא נמצאה'}</p>}
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm text-on-surface-variant">
                <span>{BASIS_LABELS[r.basis]}</span>
                {r.outsiderCommentsAfterMerge > 0 && <span>{r.outsiderCommentsAfterMerge} תגובות מחוץ לארגון אחרי המיזוג</span>}
              </p>
              <ul className="flex flex-wrap gap-x-4 gap-y-1 text-body-sm">
                {r.prs.map((p) => (
                  <li key={p.key}>
                    <ExternalLink href={p.url || `https://github.com/Otzaria/${encodeURIComponent(p.repo)}/pull/${p.number}`}><Ltr>{p.key}</Ltr></ExternalLink>
                    {' '}{p.merged ? 'מוזג' : p.state === 'OPEN' ? 'פתוח' : 'נסגר'}
                    {p.closesIssue ? ', סוגר' : ', מזכיר'}
                    {p.inLatestRelease ? `, ${REL[p.inLatestRelease]}` : ''}
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </ul>
      ) : (
        <EmptyState icon="fact_check" title={rows.length ? 'אין issues שמתאימים לסינון' : 'אין issues פתוחים עם PR מקושר'} />
      )}
    </section>
  )
}
