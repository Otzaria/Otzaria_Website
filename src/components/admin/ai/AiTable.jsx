import { cx } from '@/components/ui/cx'

/**
 * טבלת נתונים של מסך ה-AI: כותרות אמיתיות (th scope=col), שורה ראשונה כ-th scope=row, גלילה אופקית בתוך
 * עצמה בטלפון (לא מרחיבה את הדף). caption — השם הנגיש (גלוי לקורא מסך בלבד).
 *
 * @param {{ caption: string, columns: { key: string, label: import('react').ReactNode, align?: 'start'|'end', className?: string,
 *   render?: (row: any) => import('react').ReactNode }[], rows: any[], rowKey: (row: any) => string, emptyText?: string,
 *   className?: string }} props
 */
export default function AiTable({ caption, columns, rows, rowKey, emptyText = 'אין נתונים', className }) {
  if (!rows.length) return <p className="py-3 text-body-sm text-on-surface-variant">{emptyText}</p>
  return (
    <div className={cx('scrollbar-thin overflow-x-auto', className)}>
      <table className="w-full border-collapse text-body-md">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-outline-variant">
            {columns.map((c) => (
              <th key={c.key} scope="col" className={cx('px-3 py-2 text-label-md font-semibold text-on-surface-variant', c.align === 'end' ? 'text-end' : 'text-start', c.className)}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)} className="border-b border-outline-variant last:border-0">
              {columns.map((c, i) => {
                const Cell = i === 0 ? 'th' : 'td'
                return (
                  <Cell
                    key={c.key}
                    scope={i === 0 ? 'row' : undefined}
                    className={cx('px-3 py-2 align-middle text-on-surface', i === 0 && 'font-normal', c.align === 'end' ? 'text-end tabular-nums' : 'text-start', c.className)}
                  >
                    {c.render ? c.render(row) : row[c.key]}
                  </Cell>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
