'use client'

import { useId, useState } from 'react'
import Button from '@/components/ui/Button'
import CheckRow from '@/components/ui/CheckRow'
import { fieldClasses } from '@/components/ui/fieldStyles'
import SegmentedControl from '@/components/ui/SegmentedControl'
import SelectMenu from '@/components/ui/SelectMenu'
import { COLUMNS, defaultColumns, moveColumn, toggleColumn } from '@/lib/devhub/hub/columns'
import { DENSITY_LABELS } from '@/lib/devhub/hub/labels'
import { DEFAULT_SORT, SORT_KEYS, normalizeSort } from '@/lib/devhub/hub/sorting'
import { HUB_HOMES, PREFS_LIMITS } from '@/lib/devhub/hub/views'

const SORT_CHOICES = {
  issues: ['targetVersion', 'priority', 'workState', 'updated', 'created', 'title', 'repo', 'number', 'comments', 'effort', 'waitingOn', 'ci'],
  prs: ['updated', 'created', 'title', 'repo', 'number', 'comments', 'ci', 'idle', 'waitingOn', 'targetVersion'],
}
const sortOptions = (kind) => SORT_CHOICES[kind].map((value) => ({ value, label: SORT_KEYS[value].label }))
const HOME_LABELS = { hub: 'דף הבית של מרכז העבודה', issues: 'כל האיסויים', prs: 'כל ה-PR', mine: 'המשימות שלי', 'free-tasks': 'משימות פנויות' }
const HOME_OPTIONS = HUB_HOMES.map((value) => ({ value, label: HOME_LABELS[value] }))
const SYNC_TEXT = { local: 'נשמרות בדפדפן שלכם.', syncing: 'שומר בחשבון…', synced: 'נשמרות בחשבון שלכם ומסתנכרנות בין מכשירים.', offline: 'נשמרות בדפדפן שלכם בלבד כרגע (אין חיבור לחשבון); ינסו להסתנכרן בפעם הבאה.' }
const DENSITY_OPTIONS = Object.entries(DENSITY_LABELS).map(([value, label]) => ({ value, label }))

function SortLevel({ kind, label, spec, index, onChange, allowNone }) {
  const current = spec[index] || null
  const options = sortOptions(kind)
  const setKey = (key) => {
    const rest = spec.filter((s, i) => i !== index && s.key !== key)
    if (!key) return onChange(normalizeSort(rest.length ? rest : DEFAULT_SORT))
    const entry = { key, dir: current?.key === key ? current.dir : SORT_KEYS[key].defaultDir }
    const next = [...rest]
    next.splice(Math.min(index, next.length), 0, entry)
    onChange(normalizeSort(next))
  }
  const flip = () => onChange(normalizeSort(spec.map((s, i) => (i === index ? { ...s, dir: s.dir === 'asc' ? 'desc' : 'asc' } : s))))
  return (
    <div className="flex items-end gap-1">
      <SelectMenu label={label} options={options} value={current?.key ?? null} onChange={(v) => setKey(v || null)} allLabel={allowNone ? 'ללא' : null} placeholder="ללא" />
      {current && <Button variant="text" size="sm" iconOnly icon={current.dir === 'asc' ? 'arrow_upward' : 'arrow_downward'} aria-label={`כיוון המיון: ${current.dir === 'asc' ? 'עולה' : 'יורד'}. לחצו להיפוך`} onClick={flip} />}
    </div>
  )
}

/** ניהול עמודות: הצגה והסתרה, וסדר (הכותרת נעולה) */
function ColumnsManager({ kind, columns, onChange }) {
  return (
    <details className="relative">
      <summary className="cursor-pointer rounded text-label-lg text-primary">עמודות</summary>
      <div className="mt-2 flex max-w-sm flex-col gap-0.5 rounded-(--card-radius) bg-(--card-bg) p-3 ring-1 ring-(--card-raised-ring)">
        <ul aria-label="עמודות הטבלה">
          {columns.order.map((id, i) => {
            const def = COLUMNS[kind].find((c) => c.id === id)
            if (!def) return null
            return (
              <li key={id} className="flex items-center gap-1">
                <CheckRow className="flex-1" checked={def.locked || !columns.hidden.includes(id)} disabled={def.locked} onChange={() => onChange(toggleColumn(kind, columns, id))}>{def.label}</CheckRow>
                {!def.locked && (
                  <>
                    <Button variant="text" size="sm" iconOnly icon="arrow_upward" aria-label={`הזזת העמודה "${def.label}" קדימה`} disabled={i === 0} onClick={() => onChange(moveColumn(kind, columns, id, -1))} />
                    <Button variant="text" size="sm" iconOnly icon="arrow_downward" aria-label={`הזזת העמודה "${def.label}" אחורה`} disabled={i === columns.order.length - 1} onClick={() => onChange(moveColumn(kind, columns, id, 1))} />
                  </>
                )}
              </li>
            )
          })}
        </ul>
        <Button variant="text" size="sm" onClick={() => onChange(defaultColumns(kind))}>איפוס עמודות</Button>
      </div>
    </details>
  )
}

/**
 * סרגל כלים: מיון (ראשי ומשני), צפיפות, עמודות ותצוגות שמורות אישיות.
 * @param {{ kind: 'issues'|'prs', sort: object[], onSortChange: (s: object[]) => void, density: string, onDensityChange: (d: string) => void,
 *   columns: {order:string[], hidden:string[]}, onColumnsChange: (c: object) => void,
 *   views: {id:string, name:string}[], activeViewId: string|null, onApplyView: (id: string) => void,
 *   onSaveView: (name: string) => void, onDeleteView: (id: string) => void, home?: string, onHomeChange?: (home: string) => void,
 *   hasDefault?: boolean, canSaveDefault?: boolean, onSaveDefault?: () => void, onClearDefault?: () => void, sync?: string }} props
 */
export default function HubToolbar({ kind, sort, onSortChange, density, onDensityChange, columns, onColumnsChange, views, activeViewId, onApplyView, onSaveView, onDeleteView, home = 'hub', onHomeChange = null, hasDefault = false, canSaveDefault = false, onSaveDefault = null, onClearDefault = null, sync = 'local' }) {
  const nameId = useId()
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const save = () => {
    if (!name.trim()) return setError('נדרש שם לתצוגה.')
    if (views.length >= PREFS_LIMITS.views && !views.some((v) => v.id === activeViewId)) return setError(`אפשר לשמור עד ${PREFS_LIMITS.views} תצוגות.`)
    setError('')
    onSaveView(name)
    setName('')
  }
  return (
    <section aria-label="מיון, תצוגה ותצוגות שמורות" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <SortLevel kind={kind} label="מיון ראשי" spec={sort} index={0} onChange={onSortChange} />
        <SortLevel kind={kind} label="מיון משני" spec={sort} index={1} onChange={onSortChange} allowNone />
        <Button variant="text" size="sm" onClick={() => onSortChange([...DEFAULT_SORT])}>מיון ברירת מחדל</Button>
        <SegmentedControl label="צפיפות" options={DENSITY_OPTIONS} value={density} onChange={onDensityChange} />
        <ColumnsManager kind={kind} columns={columns} onChange={onColumnsChange} />
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <SelectMenu label="תצוגות שמורות" options={views.map((v) => ({ value: v.id, label: v.name }))} value={activeViewId} onChange={(v) => v && onApplyView(v)} placeholder={views.length ? 'בחרו תצוגה' : 'אין תצוגות שמורות'} emptyText="אין תצוגות שמורות" />
        {activeViewId && <Button variant="text" size="sm" icon="delete" onClick={() => onDeleteView(activeViewId)}>מחיקת התצוגה</Button>}
        <div className="flex flex-col gap-1">
          <label htmlFor={nameId} className="text-label-md text-on-surface">שמירת התצוגה הנוכחית</label>
          <input id={nameId} className={fieldClasses({ className: 'w-56' })} maxLength={PREFS_LIMITS.nameLength} value={name} onChange={(e) => setName(e.target.value)} placeholder="שם התצוגה" />
        </div>
        <Button variant="tonal" size="sm" icon="bookmark_add" onClick={save}>{activeViewId ? 'עדכון התצוגה' : 'שמירה'}</Button>
      </div>
      {(onHomeChange || onSaveDefault) && (
        <div className="flex flex-wrap items-end gap-3">
          {onHomeChange && <SelectMenu label="מסך הפתיחה שלי" options={HOME_OPTIONS} value={home} onChange={(v) => v && onHomeChange(v)} placeholder="דף הבית" />}
          {onSaveDefault && canSaveDefault && <Button variant="tonal" size="sm" icon="push_pin" onClick={onSaveDefault}>שמירה כברירת מחדל שלי</Button>}
          {onClearDefault && hasDefault && <Button variant="text" size="sm" icon="close" onClick={onClearDefault}>ניקוי ברירת המחדל</Button>}
        </div>
      )}
      {error && <p role="alert" className="text-body-sm text-error">{error}</p>}
      <p className="text-label-sm text-on-surface-variant" role="status">התצוגות השמורות והעדפות התצוגה כוללות מאגרים, מסננים ומיון, ו{SYNC_TEXT[sync] ?? SYNC_TEXT.local}</p>
    </section>
  )
}
