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
import { REPORT_TYPES } from '@/lib/devhub/triageLabels'
import { useUrlState } from './useUrlState'

// עותק של התוויות מ-logsQueue.js — הוא צד שרת (מודל ה-DB) ואי אפשר לייבא אותו לרכיב לקוח
const FILE_LABELS = { diagnostics: 'אבחון', errors: 'יומן שגיאות', minidump: 'קובץ קריסה' }
const SORTS = [{ value: 'new', label: 'החדשים קודם' }, { value: 'old', label: 'הוותיקים קודם' }]

/**
 * הדיווחים האחרונים עם קבצי אבחון — כל שורה מקשרת למסך הדיווח בניהול (שם ההורדה, תצוגת האבחון והפנייה למדווח).
 * בלי פרטי קשר: השרת לא שולח אותם בכלל.
 * @param {{ rows: object[], total: number }} props
 */
export default function LogReports({ rows, total }) {
  const [q, setQ] = useUrlState('q', '')
  const [kind, setKind] = useUrlState('kind', null)
  const [type, setType] = useUrlState('type', null)
  const [sort, setSort] = useUrlState('sort', 'new', { allowed: SORTS.map((o) => o.value) })
  const types = useMemo(() => {
    const c = new Map()
    for (const r of rows) c.set(r.type, (c.get(r.type) || 0) + 1)
    return [...c].map(([value, count]) => ({ value, label: REPORT_TYPES[value] || value, count }))
  }, [rows])
  const shown = useMemo(() => {
    const list = rows.filter((r) => (!kind || r.files.some((f) => f.kind === kind)) && (!type || r.type === type)
      && matches([r.title, r.appVersion, r.platform, REPORT_TYPES[r.type], r.reportId].join(' '), q))
    return sort === 'old' ? [...list].reverse() : list
  }, [rows, kind, type, q, sort])

  return (
    <section className="flex flex-col gap-4" aria-label="דיווחים עם קבצי אבחון">
      <div className="flex flex-col gap-3 md:flex-row md:items-end">
        <SearchField label="חיפוש דיווח" value={q} onSearch={setQ} placeholder="כותרת, גרסה, מערכת הפעלה" className="md:flex-1" />
        <SelectMenu label="סוג" options={types} value={type} onChange={(v) => setType(v || null)} allLabel="כל הסוגים" />
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2.5" role="group" aria-label="סוג הקובץ">
        {Object.entries(FILE_LABELS).map(([k, label]) => (
          <Chip key={k} selected={kind === k} onClick={() => setKind(kind === k ? null : k)} count={rows.filter((r) => r.files.some((f) => f.kind === k)).length}>{label}</Chip>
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
              <h3 className="min-w-0 text-title-sm text-on-surface">
                <Link href={r.adminUrl} prefetch={false} className={cx('inline-flex min-h-[24px] items-center rounded text-primary underline-offset-2 hover:underline', FOCUS_RING)}>{r.title}</Link>
              </h3>
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm text-on-surface-variant">
                <span>{REPORT_TYPES[r.type] || r.type}</span>
                {r.appVersion && <span>גרסה <Ltr>{r.appVersion}</Ltr></span>}
                {r.platform && <Ltr>{r.platform}</Ltr>}
                {r.issueNumber && <ReportIssueRef label="issue" number={r.issueNumber} repo={r.issueRepo} url={r.issueUrl} />}
                {r.createdAt && <RelativeTime date={r.createdAt} prefix="התקבל" />}
              </p>
              <ul className="flex flex-wrap gap-1.5" aria-label="קבצים מצורפים">
                {r.files.map((f) => <li key={f.kind}><Badge>{FILE_LABELS[f.kind]}</Badge></li>)}
              </ul>
            </Card>
          ))}
        </ul>
      ) : (
        <EmptyState icon="terminal" title={rows.length ? 'אין דיווחים שמתאימים לסינון' : 'אין דיווחים עם קבצי אבחון'} />
      )}
    </section>
  )
}
