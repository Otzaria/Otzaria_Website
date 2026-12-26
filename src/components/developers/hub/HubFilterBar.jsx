'use client'

import { useId } from 'react'
import Button from '@/components/ui/Button'
import Chip from '@/components/ui/Chip'
import { fieldClasses } from '@/components/ui/fieldStyles'
import SearchField from '@/components/ui/SearchField'
import SelectMenu from '@/components/ui/SelectMenu'
import { useHebrewLabel } from '@/components/developers/LabelName'
import { countActiveFilters, DEFAULT_FILTERS, ME } from '@/lib/devhub/hub/filters'
import {
  CI_LABELS, EFFORT_LABELS, ISSUE_TYPE_LABELS, PR_STATE_FILTER_LABELS, PR_STATE_LABELS, SOURCE_LABELS, STATE_FILTER_LABELS, WAITING_ON_LABELS,
} from '@/lib/devhub/hub/labels'
import { priorityLabel } from '@/lib/devhub/projectFields'

const NONE_LABEL = 'בלי ערך'
const mapLabel = (map) => (v) => map[v] ?? v
const same = (v) => v

/** הבוררים המרובים: מפתח המסנן, מפתח הסיכום, תווית, באילו מסכים, ותרגום ערך לתווית */
const MULTI = [
  { key: 'assignees', facet: 'assignees', label: 'מטפל', kinds: ['issues', 'prs'], labelOf: same },
  { key: 'owners', facet: 'owners', label: 'אחראי ניתוב (משוער)', kinds: ['issues', 'prs'], labelOf: same },
  { key: 'labels', facet: 'labels', label: 'תגיות', kinds: ['issues', 'prs'], labelOf: same },
  { key: 'types', facet: 'types', label: 'סוג', kinds: ['issues'], labelOf: mapLabel(ISSUE_TYPE_LABELS) },
  { key: 'areas', facet: 'areas', label: 'תחום', kinds: ['issues', 'prs'], labelOf: same },
  { key: 'priorities', facet: 'priorities', label: 'עדיפות', kinds: ['issues'], labelOf: priorityLabel },
  { key: 'efforts', facet: 'efforts', label: 'מאמץ (Effort)', kinds: ['issues'], labelOf: mapLabel(EFFORT_LABELS) },
  { key: 'versions', facet: 'versions', label: 'גרסת יעד', kinds: ['issues', 'prs'], labelOf: same },
  { key: 'statuses', facet: 'statuses', label: 'סטטוס', kinds: ['issues'], labelOf: same },
  { key: 'prStates', facet: 'prStates', label: 'מצב PR', kinds: ['issues', 'prs'], labelOf: mapLabel(PR_STATE_LABELS) },
  { key: 'ciStates', facet: 'ciStates', label: 'מצב בדיקות (CI)', kinds: ['issues', 'prs'], labelOf: mapLabel(CI_LABELS) },
  { key: 'sources', facet: 'sources', label: 'מקור', kinds: ['issues', 'prs'], labelOf: mapLabel(SOURCE_LABELS) },
  { key: 'waitingOn', facet: 'waitingOn', label: 'ממתין ל-', kinds: ['issues', 'prs'], labelOf: mapLabel(WAITING_ON_LABELS) },
]

/** אפשרויות התגיות: שם עברי (המקור כ-hint), ואותה תווית ברישיות שונה במאגרים שונים — אפשרות אחת (גם הסינון אינו תלוי ברישיות) */
function labelOptions(options, heLabel) {
  const byName = new Map()
  for (const o of options) {
    const key = String(o.value).toLowerCase()
    const prev = byName.get(key)
    const he = heLabel(o.value)
    byName.set(key, prev ? { ...prev, count: prev.count + o.count } : { ...o, ...(he ? { label: he, hint: o.value } : {}) })
  }
  return [...byName.values()].sort((a, b) => b.count - a.count)
}

const DATES = [['created', 'נפתח'], ['updated', 'עודכן'], ['closed', 'נסגר']]

/**
 * סרגל המסננים (§25), משותף ל-issues ול-PR. האפשרויות והספירות מגיעות מ-facets — מחושבים מהפריטים הנראים לצופה בלבד.
 * @param {{ kind: 'issues'|'prs', filters: object, onChange: (f: object) => void, facets: object, viewerLogin: string|null }} props
 */
export default function HubFilterBar({ kind, filters, onChange, facets, viewerLogin }) {
  const dateId = useId()
  const heLabel = useHebrewLabel()
  const set = (patch) => onChange({ ...filters, ...patch })
  const active = countActiveFilters(filters)
  const stateOptions = Object.entries(kind === 'issues' ? STATE_FILTER_LABELS : PR_STATE_FILTER_LABELS).map(([value, label]) => ({ value, label }))
  const withMe = (opts) => (viewerLogin ? [{ value: ME, label: 'אני', hint: viewerLogin }, ...opts] : opts)

  return (
    <section aria-label="מסננים" className="flex flex-col gap-3">
      <div className="flex flex-col gap-3 md:flex-row md:items-end">
        <SearchField label={kind === 'issues' ? 'חיפוש באיסויים' : 'חיפוש ב-PR'} value={filters.q} onSearch={(q) => set({ q })} placeholder="כותרת, מאגר (עברית או אנגלית), כותב, תווית או מספר" className="md:flex-1" />
        <SelectMenu label="מצב" options={stateOptions} value={filters.state} onChange={(v) => set({ state: v || DEFAULT_FILTERS.state })} />
      </div>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-2.5" role="group" aria-label="מסננים מהירים">
        {viewerLogin && <Chip selected={filters.assignees.includes(ME)} onClick={() => set({ assignees: filters.assignees.includes(ME) ? filters.assignees.filter((a) => a !== ME) : [...filters.assignees, ME] })}>משויך אליי</Chip>}
        {kind === 'issues' && <Chip selected={filters.noAssignee} onClick={() => set({ noAssignee: !filters.noAssignee })}>ללא מטפל</Chip>}
        {kind === 'issues' && <Chip selected={filters.noPr} onClick={() => set({ noPr: !filters.noPr })}>ללא PR</Chip>}
        <Chip selected={filters.blocked === true} onClick={() => set({ blocked: filters.blocked === true ? null : true })}>חסומים</Chip>
        {active > 0 && <Button variant="text" size="sm" onClick={() => onChange({ ...DEFAULT_FILTERS })}>נקה מסננים ({active})</Button>}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        {MULTI.filter((m) => m.kinds.includes(kind)).map((m) => {
          const options = (facets[m.facet] || []).map((o) => ({ value: o.value, label: o.value === 'none' ? NONE_LABEL : m.labelOf(o.value), count: o.count }))
          const all = m.key === 'assignees' ? withMe(options) : m.key === 'labels' ? labelOptions(options, heLabel) : options
          // תגית שמורה ברישיות אחרת (קישור, תצוגה שמורה) — מסומנת באפשרות המאוחדת
          const value = m.key === 'labels' ? filters.labels.map((l) => all.find((o) => o.value.toLowerCase() === l.toLowerCase())?.value ?? l) : filters[m.key]
          if (!all.length && !filters[m.key].length) return null
          return <SelectMenu key={m.key} label={m.label} multiple options={all} value={value} onChange={(v) => set({ [m.key]: v })} placeholder="הכול" searchable={all.length > 8} />
        })}
        {filters.labels.length > 1 && <Chip selected={filters.labelsMode === 'all'} onClick={() => set({ labelsMode: filters.labelsMode === 'all' ? 'any' : 'all' })}>כל התגיות יחד</Chip>}
      </div>

      <details className="text-body-sm">
        <summary className="cursor-pointer text-label-lg text-primary">תאריכים</summary>
        <div className="mt-2 flex flex-wrap gap-4">
          {DATES.filter(([k]) => kind === 'issues' || k !== 'closed' || filters.state !== 'open').map(([k, label]) => (
            <fieldset key={k} className="flex items-end gap-2">
              <legend className="mb-1 text-label-md text-on-surface">{label}</legend>
              <label htmlFor={`${dateId}-${k}-from`} className="sr-only">{label} מתאריך</label>
              <input id={`${dateId}-${k}-from`} type="date" className={fieldClasses({ className: 'w-44' })} value={filters[`${k}From`] || ''} onChange={(e) => set({ [`${k}From`]: e.target.value || null })} />
              <span aria-hidden="true">–</span>
              <label htmlFor={`${dateId}-${k}-to`} className="sr-only">{label} עד תאריך</label>
              <input id={`${dateId}-${k}-to`} type="date" className={fieldClasses({ className: 'w-44' })} value={filters[`${k}To`] || ''} onChange={(e) => set({ [`${k}To`]: e.target.value || null })} />
            </fieldset>
          ))}
        </div>
      </details>
    </section>
  )
}
