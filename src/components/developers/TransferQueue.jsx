'use client'

import { useMemo } from 'react'
import Badge from '@/components/ui/Badge'
import Card from '@/components/ui/Card'
import Chip from '@/components/ui/Chip'
import EmptyState from '@/components/ui/EmptyState'
import Ltr from '@/components/ui/Ltr'
import SearchField from '@/components/ui/SearchField'
import SelectMenu from '@/components/ui/SelectMenu'
import { matches } from '@/lib/devhub/heNormalize'
import ExternalLink from './ExternalLink'
import RepoName from './RepoName'
import { useUrlState } from './useUrlState'

const STATUS = {
  open: { label: 'פתוח — ממתין להחלטה', tone: 'info' },
  snapshot: { label: 'לפי הצילום (אין מצב חי)', tone: 'neutral' },
  transferred: { label: 'כבר הועבר', tone: 'success' },
  closed: { label: 'נסגר', tone: 'neutral' },
  missing: { label: 'לא נמצא', tone: 'warning' },
}
const CONFIDENCE = { high: 'ודאות גבוהה', medium: 'ודאות בינונית', low: 'ודאות נמוכה' }
const CONF_RANK = { high: 0, medium: 1, low: 2 }
const SORTS = [{ value: 'confidence', label: 'ודאות גבוהה קודם' }, { value: 'new', label: 'issue חדש קודם' }, { value: 'old', label: 'issue ותיק קודם' }]
const SORT_CMP = {
  confidence: (a, b) => (CONF_RANK[a.confidence] ?? 3) - (CONF_RANK[b.confidence] ?? 3) || b.number - a.number,
  new: (a, b) => b.number - a.number,
  old: (a, b) => a.number - b.number,
}

/**
 * תור העברת issues — תצוגה בלבד: היעד המוצע, הנימוק, ההשלכות, וחסימה לדיווחים מהתוכנה עד תיקון ההעברה.
 * ברירת המחדל מסתירה issues שכבר נסגרו או הועברו.
 * @param {{ rows: object[], names?: Record<string,string> }} props
 */
export default function TransferQueue({ rows, names = {} }) {
  const [q, setQ] = useUrlState('q', '')
  const [target, setTarget] = useUrlState('target', null)
  const [onlyBlocked, setOnlyBlocked] = useUrlState('blocked', false)
  const [showDone, setShowDone] = useUrlState('done', false)
  const [sort, setSort] = useUrlState('sort', 'confidence', { allowed: SORTS.map((o) => o.value) })

  const active = useMemo(() => rows.filter((r) => showDone || !['closed', 'transferred'].includes(r.status)), [rows, showDone])
  const targets = useMemo(() => {
    const m = new Map()
    for (const r of active) m.set(r.targetRepo, (m.get(r.targetRepo) || 0) + 1)
    return [...m].map(([value, count]) => ({ value, label: names[value] || value, count })).sort((a, b) => b.count - a.count)
  }, [active, names])
  const shown = useMemo(() => active.filter((r) => (!target || r.targetRepo === target) && (!onlyBlocked || r.blocked)
    && (matches([r.title, r.rationale, r.targetRepo, names[r.targetRepo], ...(r.labels || [])].filter(Boolean).join(' '), q) || String(r.number) === q.replace('#', ''))).sort(SORT_CMP[sort] || SORT_CMP.confidence), [active, target, onlyBlocked, q, names, sort])

  return (
    <section className="flex flex-col gap-4" aria-label="תור העברות">
      <h2 className="sr-only">issues שמומלץ להעביר</h2>
      <div className="flex flex-col gap-3 md:flex-row md:items-end">
        <SearchField label="חיפוש issue" value={q} onSearch={setQ} placeholder="כותרת, נימוק, מאגר יעד או מספר" className="md:flex-1" />
        <SelectMenu label="מאגר יעד" options={targets} value={target} onChange={(v) => setTarget(v || null)} allLabel="כל היעדים" />
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2.5">
        <Chip selected={onlyBlocked} onClick={() => setOnlyBlocked((v) => !v)} icon="block" count={active.filter((r) => r.blocked).length}>חסום עד תיקון ההעברה</Chip>
        <Chip selected={showDone} onClick={() => setShowDone((v) => !v)} count={rows.length - rows.filter((r) => !['closed', 'transferred'].includes(r.status)).length}>הצג גם שנסגרו או הועברו</Chip>
        <SelectMenu label="מיון" hideLabel variant="quiet" icon="sort_by_alpha" options={SORTS} value={sort} onChange={(v) => setSort(v || 'confidence')} className="ms-auto" />
      </div>
      <p role="status" className="text-body-sm text-on-surface-variant">{shown.length === 1 ? 'issue אחד' : `${shown.length} issues`}</p>
      {shown.length ? (
        <ul className="flex flex-col gap-3">
          {shown.map((r) => (
            <Card as="li" key={r.number} tone="raised" padding="sm" className="flex flex-col gap-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h3 className="min-w-0 text-title-sm text-on-surface"><ExternalLink href={r.url}>{r.title}</ExternalLink></h3>
                <div className="flex flex-wrap gap-1.5">
                  {r.blocked && <Badge tone="error" icon="block">חסום עד תיקון ההעברה</Badge>}
                  <Badge tone={STATUS[r.status]?.tone}>{STATUS[r.status]?.label}</Badge>
                </div>
              </div>
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm text-on-surface-variant">
                <span><RepoName repo={r.repo} names={names} /> <Ltr>#{r.liveNumber ?? r.number}</Ltr></span>
                <span>יעד מוצע: <strong className="font-semibold text-on-surface"><RepoName repo={r.targetRepo} names={names} /></strong></span>
                {r.alternatives.length > 0 && <span>חלופות: {r.alternatives.map((a) => <Ltr key={a}>{a} </Ltr>)}</span>}
                <span>{CONFIDENCE[r.confidence]}</span>
              </p>
              {r.rationale && <p className="text-body-md text-on-surface">{r.rationale}</p>}
              {r.implications.length > 0 && (
                <ul className="list-disc ps-5 text-body-sm text-on-surface">
                  {r.implications.map((s) => <li key={s}>{s}</li>)}
                </ul>
              )}
              {r.linkedPrs?.length > 0 && (
                <p className="flex flex-wrap gap-x-3 text-body-sm">
                  {r.linkedPrs.map((p) => (
                    <ExternalLink key={`${p.repo}#${p.number}`} href={`https://github.com/Otzaria/${encodeURIComponent(p.repo)}/pull/${p.number}`}>
                      <Ltr>{`${p.repo}#${p.number}`}</Ltr> ({p.state === 'OPEN' ? 'פתוח' : p.state === 'MERGED' ? 'מוזג' : 'נסגר'})
                    </ExternalLink>
                  ))}
                </p>
              )}
            </Card>
          ))}
        </ul>
      ) : (
        <EmptyState icon="swap_horiz" title={rows.length ? 'אין issues שמתאימים לסינון' : 'אין המלצות העברה'} />
      )}
    </section>
  )
}
