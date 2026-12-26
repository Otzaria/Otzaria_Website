'use client'

import { useId, useState } from 'react'
import AppIcon from '@/components/ui/AppIcon'
import Loader from '@/components/ui/Loader'
import { cx } from '@/components/ui/cx'
import { FOCUS_RING } from '@/components/ui/focusRing'
import { APPROVAL_TOOLS } from '@/lib/ai/toolDisplay'

/**
 * מצב הפעלת כלי לתצוגה: running | ok | error | awaiting | skipped | done
 * (done — כלי שרת, כמו חיפוש ברשת, שאין לו הודעת תוצאה נפרדת).
 * @param {{ server?: boolean, name?: string }} tool
 * @param {{ isError?: boolean }|undefined} result
 * @param {boolean} streaming  התשובה עוד בכתיבה
 * @param {string} [messageStatus]  סטטוס הודעת התשובה
 */
export function toolState(tool, result, streaming, messageStatus) {
  if (result) return result.isError ? 'error' : 'ok'
  if (streaming) return 'running'
  if (!tool?.server) {
    // פעולת כתיבה שממתינה להכרעה (הפרטים בכרטיס האישור)
    if (messageStatus === 'awaiting_approval' && APPROVAL_TOOLS.has(tool?.name)) return 'awaiting'
    // התשובה נעצרה/נכשלה לפני שהכלי רץ — אין לו תוצאה, והמודל יקבל "לא בוצע"
    if (messageStatus === 'stopped' || messageStatus === 'error') return 'skipped'
  }
  return 'done'
}

const STATE_LABEL = { running: 'פועל…', ok: 'הצליח', error: 'נכשל', awaiting: 'ממתין לאישור', skipped: 'לא בוצע', done: 'הסתיים' }

function ToolRow({ tool, result, streaming, messageStatus }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const state = toolState(tool, result, streaming, messageStatus)
  const preview = typeof result?.preview === 'string' ? result.preview : ''
  const label = (
    <>
      <AppIcon name={tool.icon || 'construction'} className="shrink-0 text-icon-sm text-on-surface-variant" />
      <span dir="auto" className="min-w-0 flex-1 truncate text-start" title={tool.label}>{tool.label || tool.name}</span>
      {state === 'running' && <Loader size="inline" decorative />}
      {state === 'ok' && <AppIcon name="check_circle" className="shrink-0 text-icon-sm text-success" />}
      {state === 'error' && <AppIcon name="error" className="shrink-0 text-icon-sm text-error" />}
      {state === 'awaiting' && <AppIcon name="schedule" className="shrink-0 text-icon-sm text-on-surface-variant" />}
      {state === 'skipped' && <span aria-hidden="true" className="shrink-0 text-label-sm text-on-surface-variant">לא בוצע</span>}
      <span className="sr-only">({STATE_LABEL[state]})</span>
    </>
  )
  return (
    <li>
      {preview ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((o) => !o)}
          className={cx('flex w-full items-center gap-2 rounded-control px-2 py-1 hover:bg-surface-container-high', FOCUS_RING)}
        >
          {label}
          <AppIcon name={open ? 'expand_less' : 'expand_more'} className="shrink-0 text-icon-sm text-on-surface-variant" />
        </button>
      ) : (
        <div className="flex items-center gap-2 px-2 py-1">{label}</div>
      )}
      {open && preview && (
        <pre
          id={id}
          dir="auto"
          tabIndex={0}
          className={cx('scrollbar-thin mx-2 mb-1 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-control px-3 py-2 font-code text-body-sm', result?.isError ? 'bg-error-container text-on-error-container' : 'bg-surface-container text-on-surface', FOCUS_RING)}
        >
          {preview}
        </pre>
      )}
    </li>
  )
}

/**
 * שורות "פעילות" של הכלים שהמודל הפעיל בתשובה: אייקון ותיאור בעברית, הצלחה/כישלון לפי הודעת
 * tool_results המתאימה (toolUseId), ופירוט מתקפל של התוצאה.
 * @param {{ tools: any[], results: Map<string, any>, streaming?: boolean, messageStatus?: string }} props
 */
export default function ToolActivity({ tools, results, streaming = false, messageStatus }) {
  if (!tools?.length) return null
  return (
    <ul aria-label="פעילות כלים" className="flex flex-col rounded-card border border-outline-subtle py-1 text-body-sm text-on-surface">
      {tools.map((t) => (
        <ToolRow key={t.id} tool={t} result={results?.get(t.id)} streaming={streaming} messageStatus={messageStatus} />
      ))}
    </ul>
  )
}
