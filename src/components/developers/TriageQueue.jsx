'use client'

import { useMemo } from 'react'
import Link from 'next/link'
import Badge from '@/components/ui/Badge'
import Card from '@/components/ui/Card'
import Chip from '@/components/ui/Chip'
import EmptyState from '@/components/ui/EmptyState'
import Ltr from '@/components/ui/Ltr'
import RelativeTime from '@/components/ui/RelativeTime'
import SearchField from '@/components/ui/SearchField'
import SelectMenu from '@/components/ui/SelectMenu'
import ReportIssueRef from './ReportIssueRef'
import { cx } from '@/components/ui/cx'
import { FOCUS_RING } from '@/components/ui/focusRing'
import { matches } from '@/lib/devhub/heNormalize'
import { REPORT_TYPES, TRIAGE_BUCKETS } from '@/lib/devhub/triageLabels'
import { useUrlState } from './useUrlState'

const SORTS = [{ value: 'new', label: 'החדשים קודם' }, { value: 'old', label: 'הוותיקים קודם' }]

/**
 * דיווחים מהתוכנה שעוד לא הגיעו ל-GitHub או שעוכבו — כל שורה מקשרת למסך הדיווח בניהול, שם הטיפול.
 * בלי פרטי קשר של המדווח (השרת לא שולח אותם בכלל).
 * @param {{ rows: object[], total: number }} props
 */
export default function TriageQueue({ rows, total }) {
  const [q, setQ] = useUrlState('q', '')
  const [bucket, setBucket] = useUrlState('bucket', null)
  const [type, setType] = useUrlState('type', null)
  const [sort, setSort] = useUrlState('sort', 'new', { allowed: SORTS.map((o) => o.value) })
  const types = useMemo(() => Object.entries(REPORT_TYPES).map(([value, label]) => ({ value, label, count: rows.filter((r) => r.type === value).length })).filter((o) => o.count), [rows])
  const counts = useMemo(() => rows.reduce((a, r) => ({ ...a, [r.bucket]: (a[r.bucket] || 0) + 1 }), {}), [rows])
  const shown = useMemo(() => {
    const list = rows.filter((r) => (!bucket || r.bucket === bucket) && (!type || r.type === type)
      && matches([r.title, r.appVersion, r.platform, REPORT_TYPES[r.type], r.reportId].join(' '), q))
    // השרת שולח מהחדש לישן
    return sort === 'old' ? [...list].reverse() : list
  }, [rows, bucket, type, q, sort])

  return (
    <section className="flex flex-col gap-4" aria-label="דיווחים לטיפול">
      <div className="flex flex-col gap-3 md:flex-row md:items-end">
        <SearchField label="חיפוש דיווח" value={q} onSearch={setQ} placeholder="כותרת, גרסה, מערכת הפעלה" className="md:flex-1" />
        <SelectMenu label="סוג" options={types} value={type} onChange={(v) => setType(v || null)} allLabel="כל הסוגים" />
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2.5" role="group" aria-label="מצב">
        {Object.entries(TRIAGE_BUCKETS).map(([key, b]) => (
          <Chip key={key} selected={bucket === key} onClick={() => setBucket(bucket === key ? null : key)} count={counts[key] || 0}>{b.label}</Chip>
        ))}
        <SelectMenu label="מיון" hideLabel variant="quiet" icon="sort_by_alpha" options={SORTS} value={sort} onChange={(v) => setSort(v || 'new')} className="ms-auto" />
      </div>
      <p role="status" className="text-body-sm text-on-surface-variant">
        {shown.length === 1 ? 'דיווח אחד' : `${shown.length} דיווחים`}{total > rows.length ? ` (מתוך ${total}; מוצגים ${rows.length} האחרונים)` : ''}
      </p>
      {shown.length ? (
        <ul className="flex flex-col gap-3">
          {shown.map((r) => (
            <Card as="li" key={r.reportId} tone="raised" padding="sm" className="flex flex-col gap-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h3 className="min-w-0 text-title-sm text-on-surface">
                  <Link href={r.adminUrl} prefetch={false} className={cx('inline-flex min-h-[24px] items-center rounded text-primary underline-offset-2 hover:underline', FOCUS_RING)}>{r.title}</Link>
                </h3>
                <Badge tone={TRIAGE_BUCKETS[r.bucket]?.tone}>{TRIAGE_BUCKETS[r.bucket]?.label}</Badge>
              </div>
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm text-on-surface-variant">
                <span>{REPORT_TYPES[r.type] || r.type}</span>
                {r.appVersion && <span>גרסה <Ltr>{r.appVersion}</Ltr></span>}
                {r.platform && <Ltr>{r.platform}</Ltr>}
                {r.triageRuns > 0 && <span>{r.triageRuns === 1 ? 'בדיקה אוטומטית אחת' : `${r.triageRuns} בדיקות אוטומטיות`}</span>}
                {r.linkedIssue && <ReportIssueRef label="מקושר ל-" number={r.linkedIssue} repo={r.linkedIssueRepo} url={r.linkedIssueUrl} />}
                {r.createdAt && <RelativeTime date={r.createdAt} prefix="התקבל" />}
              </p>
            </Card>
          ))}
        </ul>
      ) : (
        <EmptyState icon="inbox" title={rows.length ? 'אין דיווחים שמתאימים לסינון' : 'אין דיווחים שממתינים לטיפול'} />
      )}
    </section>
  )
}
