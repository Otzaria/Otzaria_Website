'use client'

import { useRef, useState } from 'react'
import Button from '@/components/ui/Button'
import SelectMenu from '@/components/ui/SelectMenu'
import { fieldClasses } from '@/components/ui/fieldStyles'
import { EFFORT_LABELS, ISSUE_TYPE_LABELS } from '@/lib/devhub/hub/labels'
import { ACTIONS_ENDPOINT, INLINE_ACTIONS, selectOptions, splitList } from '@/lib/devhub/hub/inlineActions'
import { buildBulkRequests, runBulkRequests } from '@/lib/devhub/hub/bulkActions'

const newKey = () => globalThis.crypto?.randomUUID?.() || `k-${Date.now()}-${Math.random().toString(36).slice(2)}`
const labels = { effort: EFFORT_LABELS, issueType: ISSUE_TYPE_LABELS }
async function send(body) {
  const res = await fetch(ACTIONS_ENDPOINT, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(body),
  })
  return { status: res.status, body: await res.json() }
}

export default function BulkActionPanel({ items, actions, onBusy, onApplied, onRefresh, onClear }) {
  const [action, setAction] = useState('')
  const [input, setInput] = useState({})
  const [results, setResults] = useState([])
  const [phase, setPhase] = useState('edit')
  const [error, setError] = useState('')
  const running = useRef(false)
  const busy = phase === 'previewing' || phase === 'writing'
  const planCount = results.filter((entry) => entry.result?.kind === 'plan').length
  const edit = (next) => { setInput(next); setResults([]); setPhase('edit'); setError('') }

  async function run(preview) {
    if (running.current) return
    let requests
    try { requests = preview ? buildBulkRequests(items, action, input, newKey) : results }
    catch (e) { setError(e.message); return }
    running.current = true
    onBusy(true)
    setPhase(preview ? 'previewing' : 'writing')
    setResults([])
    let refresh = false
    try {
      await runBulkRequests(requests, { preview, send, onResult: (entry) => {
        setResults((prev) => [...prev, entry])
        if (!preview) {
          if (entry.result.kind === 'done') onApplied(entry.item, action, input)
          if (entry.result.refresh) refresh = true
        }
      } })
    } finally {
      setPhase(preview ? 'confirm' : 'done')
      running.current = false
      onBusy(false)
      if (refresh) onRefresh()
    }
  }

  return (
    <section aria-label="פעולות על איסויים נבחרים" className="flex flex-col gap-3 rounded-(--card-radius) bg-surface-container p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-title-md">פעולות מרוכזות · {items.length} איסויים</h2>
        <Button variant="text" size="sm" disabled={busy} onClick={onClear}>ניקוי בחירה</Button>
      </div>
      <SelectMenu label="פעולה מרוכזת" options={actions.map((id) => ({ value: id, label: INLINE_ACTIONS[id].label }))} value={action || null}
        allLabel={null} placeholder="בחרו פעולה" disabled={busy} onChange={(id) => { setAction(id || ''); edit({}) }} />
      {action && INLINE_ACTIONS[action].input === 'select' && <SelectMenu label="ערך חדש לכל הנבחרים" options={selectOptions(action, labels)} value={input.value || null}
        allLabel={null} disabled={busy} onChange={(value) => edit({ value })} />}
      {action === 'assign' && <label className="flex flex-col gap-1">שם משתמש ב-GitHub<input dir="ltr" className={fieldClasses()} disabled={busy} value={input.login || ''} onChange={(e) => edit({ login: e.target.value })} /></label>}
      {action === 'set-labels' && <>
        <label className="flex flex-col gap-1">תגיות להוספה (מופרדות בפסיק)<input dir="ltr" className={fieldClasses()} disabled={busy} value={input.labelsAdd || ''} onChange={(e) => edit({ ...input, labelsAdd: e.target.value })} /></label>
        <label className="flex flex-col gap-1">תגיות להסרה (מופרדות בפסיק)<input dir="ltr" className={fieldClasses()} disabled={busy} value={input.labelsRemoveText || ''} onChange={(e) => edit({ ...input, labelsRemoveText: e.target.value, labelsRemove: splitList(e.target.value) })} /></label>
      </>}
      {error && <p role="alert" className="text-error">{error}</p>}
      {phase === 'edit' && <div><Button disabled={!action || busy} onClick={() => run(true)}>תצוגה מקדימה</Button></div>}
      {results.length > 0 && <ul className="flex flex-col gap-1" aria-label="תוצאות לכל איסוי">
        {results.map(({ item, result }) => <li key={item.key} className="text-body-sm">
          <bdi>{item.key}</bdi> · {phase === 'done' && result.kind === 'plan' ? 'תוכנית בלבד — לא בוצעה כתיבה' : result.title}
          {result.plan?.length > 0 && <ul className="list-disc ps-5">{result.plan.map((step, i) => <li key={i}>{step.description}</li>)}</ul>}
        </li>)}
      </ul>}
      {busy && <p role="status">{phase === 'previewing' ? 'בודק כל איסוי…' : 'מבצע לפי הסדר…'}</p>}
      {phase === 'confirm' && <div className="flex flex-wrap gap-2">
        <Button disabled={!planCount} onClick={() => run(false)}>אישור וביצוע ({planCount})</Button>
        <Button variant="text" onClick={() => edit(input)}>חזרה לעריכה</Button>
      </div>}
      {phase === 'done' && <p role="status">הפעולות הסתיימו. בדקו את התוצאה לכל איסוי לפני פעולה נוספת.</p>}
    </section>
  )
}
