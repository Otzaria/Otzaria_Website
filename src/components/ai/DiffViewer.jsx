'use client'

import { useId, useMemo, useState } from 'react'
import AppIcon from '@/components/ui/AppIcon'
import Badge from '@/components/ui/Badge'
import { cx } from '@/components/ui/cx'
import { FOCUS_RING } from '@/components/ui/focusRing'
import { GAP_MARK, parseUnifiedDiff } from './diffLines'

/** פעולה על קובץ בקומיט (preview.files[].action) */
export const FILE_ACTION_LABELS = { create: 'קובץ חדש', update: 'עדכון', delete: 'מחיקה' }
/** מצב קובץ ב-Pull Request (preview.files[].status — מ-GitHub compare) */
export const PR_FILE_STATUS_LABELS = {
  added: 'קובץ חדש', modified: 'עדכון', removed: 'מחיקה', renamed: 'שינוי שם', copied: 'העתקה', changed: 'שינוי', unchanged: 'ללא שינוי',
}
const KIND_TONES = {
  create: 'success', added: 'success', copied: 'success',
  delete: 'error', removed: 'error',
  renamed: 'info',
}
/** מעל מספר הקבצים הזה — סגורים כברירת מחדל */
export const AUTO_EXPAND_MAX_FILES = 3

/**
 * תווית וגוון לתג הקובץ — לפי action (קומיט) או status (PR); לא מוכר — הערך כמו שהוא.
 * @param {{ action?: string, status?: string }} file
 * @returns {{ label: string, tone: 'success'|'error'|'info'|'neutral' } | null}
 */
export function fileKindBadge(file) {
  const kind = file?.action || file?.status
  if (!kind) return null
  const label = FILE_ACTION_LABELS[kind] || PR_FILE_STATUS_LABELS[kind] || String(kind)
  return { label, tone: KIND_TONES[kind] || 'neutral' }
}

/** "dir/sub/" ו-"name.js" — כדי שהתיקייה תתקצר והשם יישאר גלוי */
function splitPath(path) {
  const p = String(path || '')
  const i = p.lastIndexOf('/')
  return i < 0 ? { dir: '', base: p } : { dir: p.slice(0, i + 1), base: p.slice(i + 1) }
}

/**
 * תצוגת שינויים בקבצים (diff מאוחד) — לכרטיס האישור של פעולות גיטהאב בצ'אט ה-AI.
 * קטע מתקפל לכל קובץ: כותרת (חץ, תג פעולה, נתיב, +נוספו −הוסרו) וטבלת שורות עם מספרי שורה ישנים/חדשים.
 * קובץ בלי diff (קבצי PR) — כותרת בלבד, לא נפתח. ברירת מחדל: פתוחים כשיש עד 3 קבצים.
 * שורה שנוספה / הוסרה מובחנת גם בלי צבע: עמודת +/− גלויה (לא ניתנת לבחירה) ו"נוסף:" / "הוסר:" לקורא מסך.
 *
 * @param {{ files: Array<{ path: string, action?: 'create'|'update'|'delete', status?: string, added?: number,
 *   removed?: number, diff?: string, truncated?: boolean }>, defaultExpanded?: boolean, className?: string }} props
 */
export default function DiffViewer({ files, defaultExpanded, className }) {
  const list = Array.isArray(files) ? files : []
  if (!list.length) return null
  const open = defaultExpanded ?? list.length <= AUTO_EXPAND_MAX_FILES
  return (
    <ul className={cx('flex flex-col gap-2', className)}>
      {list.map((file, i) => (
        <li key={`${file?.path ?? ''}:${i}`}>
          <DiffFile file={file || {}} defaultExpanded={open} />
        </li>
      ))}
    </ul>
  )
}

function DiffFile({ file, defaultExpanded }) {
  const expandable = typeof file.diff === 'string' && file.diff !== ''
  const [expanded, setExpanded] = useState(defaultExpanded)
  const bodyId = useId()
  const isOpen = expandable && expanded
  const header = <FileHeader file={file} expandable={expandable} expanded={isOpen} />

  return (
    <div className="overflow-hidden rounded-control border border-outline-variant bg-surface">
      {expandable
        ? (
          <button
            type="button"
            aria-expanded={isOpen}
            aria-controls={bodyId}
            onClick={() => setExpanded((v) => !v)}
            className={cx('flex w-full items-center gap-2 px-3 py-2 text-start transition-colors hover:bg-surface-container', FOCUS_RING)}
          >
            {header}
          </button>
        )
        : <div className="flex w-full items-center gap-2 px-3 py-2">{header}</div>}
      {expandable && (
        <div id={bodyId} hidden={!isOpen} className="border-t border-outline-variant">
          {isOpen && <DiffTable diff={file.diff} path={file.path} />}
          {isOpen && file.truncated && (
            <p className="flex items-center gap-1.5 border-t border-outline-variant px-3 py-2 text-body-sm text-on-surface-variant">
              <AppIcon name="info" className="shrink-0 text-icon-sm" />
              ההבדלים קוצרו — מוצג רק חלק מהשינויים
            </p>
          )}
        </div>
      )}
    </div>
  )
}

function FileHeader({ file, expandable, expanded }) {
  const badge = fileKindBadge(file)
  const { dir, base } = splitPath(file.path)
  const hasStats = Number.isFinite(file.added) || Number.isFinite(file.removed)
  const added = Number.isFinite(file.added) ? file.added : 0
  const removed = Number.isFinite(file.removed) ? file.removed : 0
  return (
    <>
      {expandable && (
        <AppIcon name={expanded ? 'expand_more' : 'chevron_left'} className="shrink-0 text-icon-md text-on-surface-variant" />
      )}
      {badge && <Badge tone={badge.tone} className="shrink-0">{badge.label}</Badge>}
      <span dir="ltr" title={file.path} className="flex min-w-0 flex-1 justify-end font-code text-body-sm text-on-surface">
        {dir && <span className="truncate text-on-surface-variant">{dir}</span>}
        <span className={cx(dir ? 'shrink-0' : 'truncate')}>{base}</span>
      </span>
      {hasStats && (
        <span className="shrink-0 font-code text-label-md tabular-nums">
          <span aria-hidden="true" dir="ltr">
            <span className="text-success">+{added}</span>{' '}
            <span className="text-error">−{removed}</span>
          </span>
          <span className="sr-only">{`נוספו ${added} שורות, הוסרו ${removed} שורות`}</span>
        </span>
      )}
    </>
  )
}

const ROW_STYLES = {
  add: { row: 'bg-diff-add text-on-surface', marker: '+', sr: 'נוסף: ' },
  del: { row: 'bg-diff-remove text-on-surface', marker: '−', sr: 'הוסר: ' },
  context: { row: 'text-on-surface', marker: ' ', sr: '' },
  note: { row: 'italic text-on-surface-variant', marker: ' ', sr: '' },
}
const NUM_CELL = 'w-px select-none whitespace-nowrap px-2 text-end align-top tabular-nums text-on-surface-variant'

function DiffTable({ diff, path }) {
  const lines = useMemo(() => parseUnifiedDiff(diff), [diff])
  return (
    <div dir="ltr" className="max-w-full overflow-x-auto">
      <table className="min-w-full border-collapse font-code text-body-sm">
        <caption className="sr-only">{`השינויים בקובץ ${path || ''}`}</caption>
        <thead className="sr-only">
          <tr>
            <th scope="col">שורה ישנה</th>
            <th scope="col">שורה חדשה</th>
            <th scope="col"><span className="sr-only">סימן</span></th>
            <th scope="col">תוכן</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line, i) => <DiffRow key={i} line={line} />)}
        </tbody>
      </table>
    </div>
  )
}

function DiffRow({ line }) {
  if (line.type === 'hunk' || line.type === 'meta') {
    const gap = line.text === GAP_MARK
    return (
      <tr className={cx('text-on-surface-variant', line.type === 'hunk' && 'bg-surface-container')}>
        <td colSpan={4} className="whitespace-pre px-3 py-0.5">
          {gap
            ? <><span aria-hidden="true">⋯</span><span className="sr-only">שורות ללא שינוי הושמטו</span></>
            : line.text}
        </td>
      </tr>
    )
  }
  const s = ROW_STYLES[line.type] || ROW_STYLES.context
  return (
    <tr className={s.row} data-diff={line.type}>
      <td className={NUM_CELL}>{line.oldNo ?? ''}</td>
      <td className={NUM_CELL}>{line.newNo ?? ''}</td>
      <td aria-hidden="true" className="w-px select-none px-1 text-center align-top">{s.marker}</td>
      <td className="w-full whitespace-pre pe-4 align-top">
        {s.sr && <span className="sr-only">{s.sr}</span>}
        {line.text}
      </td>
    </tr>
  )
}
