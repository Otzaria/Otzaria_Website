'use client'

import { useState } from 'react'
import Button from '@/components/ui/Button'
import Notice from '@/components/ui/Notice'

const newKey = () => `k${(globalThis.crypto?.randomUUID?.() || `${Date.now()}${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9]/g, '')}`.slice(0, 60)
const OP_FOR = { take: 'take', 'cancel-claim': 'cancel-claim', release: 'release' }
// תוצאות שהן הצלחה "רגילה", תוכנית בלבד, או דורשות תשומת לב — לבחירת הטון
const WARN = new Set(['contested', 'requested', 'release_requested', 'already_requested', 'closed_during'])
const CHANGED = new Set(['taken', 'released', 'cancelled', 'already_mine'])

/**
 * "קח לטיפולי" / ביטול בקשה / שחרור — כפתור אחד לפי action (freeTasks.viewerAction). הממשק אינו שער הרשאה: השרת בודק הכול,
 * ומחזיר הודעה בעברית שמוצגת כפי שהיא (כולל "תוכנית בלבד" כשהמערכת ב-dry-run, ו"נשמרה בקשה לאישור מתחזק" למי שאין לו שיוך ישיר).
 * אחרי תוצאה מוצלחת שמשנה מצב — onChanged() כדי לרענן את הרשימה.
 * @param {{ repo: string, number: number, action: { id: string, he: string, enabled: boolean, disabledReason?: string|null }, onChanged?: () => void }} props
 */
export default function TakeTaskButton({ repo, number, action, onChanged }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const op = OP_FOR[action.id]
  if (!op) return <span className="text-label-sm text-on-surface-variant">{action.he}</span>

  async function run() {
    setBusy(true)
    try {
      const res = await fetch('/api/developers/automation', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify({ op, repo, number, clientKey: newKey() }),
      })
      let body = null
      try { body = await res.json() } catch { body = null }
      setResult({ status: res.status, body })
      if (body?.ok && !body.dryRun && CHANGED.has(body.outcome)) onChanged?.()
    } catch {
      setResult({ status: 0, body: { message: 'אין חיבור לשרת. נסו שוב.' } })
    } finally {
      setBusy(false)
    }
  }

  const b = result?.body
  const tone = !b ? null : b.ok ? (WARN.has(b.outcome) || b.fellBackToClaim ? 'warning' : 'info') : result.status === 409 ? 'warning' : 'error'
  return (
    <div className="flex flex-col items-start gap-2">
      <Button size="sm" variant={action.id === 'take' ? 'filled' : 'tonal'} loading={busy} disabled={!action.enabled || busy} onClick={run}>{action.he}</Button>
      {!action.enabled && action.disabledReason && <p className="text-label-sm text-on-surface-variant">{action.disabledReason}</p>}
      {b && <Notice tone={tone} role={tone === 'error' ? 'alert' : 'status'}>{b.message || 'הפעולה נכשלה.'}{b.suggestion ? ` ${b.suggestion}.` : ''}</Notice>}
    </div>
  )
}
