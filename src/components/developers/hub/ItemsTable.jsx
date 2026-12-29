'use client'

import AppIcon from '@/components/ui/AppIcon'
import Badge from '@/components/ui/Badge'
import { cx } from '@/components/ui/cx'
import { FOCUS_RING } from '@/components/ui/focusRing'
import Ltr from '@/components/ui/Ltr'
import { Fragment, useState } from 'react'
import LabelName from '@/components/developers/LabelName'
import { SORT_KEYS } from '@/lib/devhub/hub/sorting'
import ItemCell, { ReadyBadge } from './ItemCells'

/**
 * טבלת הפריטים (כל האיסויים / כל ה-PR): עמודות לפי הבחירה, כותרת ממוינת בלחיצה (aria-sort), צפופה או מורחבת.
 * לחיצה על הכותרת פותחת את חלונית הפרטים (onOpen); קישור נפרד פותח את הפריט ב-GitHub.
 * @param {{ kind: 'issues'|'prs', rows: object[], columns: {id:string,label:string,sortKey?:string}[], sort: {key:string,dir:string}[],
 *   onSort: (key: string) => void, density: 'dense'|'expanded', onOpen: (item: object, trigger: HTMLElement) => void,
 *   activeKey?: string|null, rowActions?: { render: (item: object, state: { expanded: boolean, toggle: () => void, panelId: string }) => import('react').ReactNode,
 *   renderPanel: (item: object) => import('react').ReactNode } }} props
 * rowActions — עמודת "ניהול" בסוף כל שורה: כפתור שפותח מתחת לשורה את לוח הניהול הישיר (בלי מסך נפרד), עם aria-expanded.
 */
export default function ItemsTable({ kind, rows, columns, sort, onSort, density, onOpen, activeKey = null, rowActions = null, selection = null }) {
  const [expandedKey, setExpandedKey] = useState(null)
  const primary = sort[0]
  const dense = density === 'dense'
  return (
    <div className="overflow-x-auto rounded-(--card-radius) ring-1 ring-(--card-raised-ring)">
      <table className="w-full min-w-max border-collapse text-body-sm" aria-label={kind === 'issues' ? 'כל האיסויים' : 'כל ה-PR'}>
        <thead className="bg-surface-container text-label-md text-on-surface-variant">
          <tr>
            {selection && <th scope="col" className="px-3 py-2 text-start">בחירה</th>}
            {columns.map((c) => {
              const active = c.sortKey && primary?.key === c.sortKey
              return (
                <th key={c.id} scope="col" aria-sort={active ? (primary.dir === 'asc' ? 'ascending' : 'descending') : c.sortKey ? 'none' : undefined}
                  className={cx('whitespace-nowrap px-3 py-2 text-start font-medium', c.id === 'title' && 'min-w-64')}>
                  {c.sortKey ? (
                    <button type="button" onClick={() => onSort(c.sortKey)} title={`מיון לפי ${SORT_KEYS[c.sortKey].label}`}
                      className={cx('inline-flex items-center gap-1 rounded', FOCUS_RING, active && 'text-on-surface')}>
                      {c.label}
                      <AppIcon name={active ? (primary.dir === 'asc' ? 'arrow_upward' : 'arrow_downward') : 'unfold_more'} className="text-icon-sm" />
                    </button>
                  ) : c.label}
                </th>
              )
            })}
            {rowActions && <th scope="col" className="whitespace-nowrap px-3 py-2 text-start font-medium">ניהול</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((item) => (
            <Fragment key={item.key}>
            <tr aria-selected={activeKey === item.key || undefined}
              className={cx('border-t border-outline-variant align-top hover:bg-surface-selected', activeKey === item.key && 'bg-surface-selected', item.state === 'closed' && 'text-on-surface-variant')}>
              {selection && <td className="px-3 py-2"><input type="checkbox" aria-label={`בחירה: ${item.title}`} checked={selection.keys.includes(item.key)} disabled={selection.busy || (!selection.keys.includes(item.key) && selection.keys.length >= selection.limit)} onChange={() => selection.toggle(item)} /></td>}
              {columns.map((c) => (
                <td key={c.id} className={cx('px-3', dense ? 'py-1.5' : 'py-3', c.id === 'title' ? 'max-w-[34rem]' : 'whitespace-nowrap')}>
                  {c.id === 'title' ? <TitleCell item={item} dense={dense} onOpen={onOpen} /> : <ItemCell id={c.id} item={item} />}
                </td>
              ))}
              {rowActions && (
                <td className={cx('px-3', dense ? 'py-1.5' : 'py-3')}>
                  {rowActions.render(item, { expanded: expandedKey === item.key, toggle: () => setExpandedKey((k) => (k === item.key ? null : item.key)), panelId: `manage-${item.key.replace(/[^A-Za-z0-9_-]/g, '_')}` })}
                </td>
              )}
            </tr>
            {rowActions && expandedKey === item.key && (
              <tr className="bg-surface-container-lowest">
                <td colSpan={columns.length + 1 + (selection ? 1 : 0)} className="px-4 py-3" id={`manage-${item.key.replace(/[^A-Za-z0-9_-]/g, '_')}`}>
                  {rowActions.renderPanel(item)}
                </td>
              </tr>
            )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function TitleCell({ item, dense, onOpen }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-start gap-2">
        <button type="button" onClick={(e) => onOpen(item, e.currentTarget)} aria-label={`פרטים: ${item.title}`}
          className={cx('min-w-0 rounded text-start text-on-surface hover:underline', FOCUS_RING, dense ? 'truncate' : 'break-words')}>
          {item.title}
        </button>
        <a href={item.url} target="_blank" rel="noopener noreferrer" aria-label={`פתיחה ב-GitHub: ${item.title}`}
          className={cx('mt-0.5 shrink-0 rounded text-on-surface-variant hover:text-primary', FOCUS_RING)}>
          <AppIcon name="open_in_new" className="text-icon-sm" />
        </a>
        <ReadyBadge item={item} />
      </div>
      {!dense && (
        <div className="flex flex-wrap items-center gap-1.5 text-label-sm text-on-surface-variant">
          <span>{item.repoHe}</span>
          <Ltr>#{item.number}</Ltr>
          {item.blocked && <Badge size="sm" tone="error">חסום</Badge>}
          {item.draft && <Badge size="sm" tone="warning">טיוטה</Badge>}
          {item.labels?.slice(0, 6).map((l) => <Badge key={l} size="sm"><LabelName name={l} /></Badge>)}
        </div>
      )}
    </div>
  )
}
