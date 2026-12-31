'use client'

import { useId, useState } from 'react'
import Button from '@/components/ui/Button'
import Dialog from '@/components/ui/Dialog'
import Switch from '@/components/ui/Switch'
import { FIELD_HINT, FIELD_LABEL, fieldClasses } from '@/components/ui/fieldStyles'
import { formatUsd, parseMoneyInput } from '@/lib/ai/adminFormat'
import MoneyField from './MoneyField'
import { saveUserLimit } from './aiAdminApi'

const MAX_SESSION = 1000
const MAX_WEEK = 5000
const MAX_NOTE = 500

const toText = (v) => (typeof v === 'number' ? String(v) : '')

/**
 * עריכת המכסה האישית של משתמש: מכסת סשן ומכסה שבועית (ריק = ברירת המחדל), חסימה והערה פנימית.
 * שומר רק את מה שהשתנה; onSaved מקבל את השורה המעודכנת מהשרת.
 *
 * @param {{ user: { id: string, name: string, overrides: { sessionLimitUsd: number|null, weeklyLimitUsd: number|null, blocked: boolean, note: string } },
 *   defaults: { sessionLimitUsd: number, weeklyLimitUsd: number }, onClose: () => void, onSaved: (row: any) => void }} props
 */
export default function UserLimitDialog({ user, defaults, onClose, onSaved }) {
  const noteId = useId()
  const [session, setSession] = useState(toText(user.overrides.sessionLimitUsd))
  const [week, setWeek] = useState(toText(user.overrides.weeklyLimitUsd))
  const [blocked, setBlocked] = useState(user.overrides.blocked)
  const [note, setNote] = useState(user.overrides.note || '')
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    const s = parseMoneyInput(session, MAX_SESSION)
    const w = parseMoneyInput(week, MAX_WEEK)
    const next = {}
    if (Number.isNaN(s)) next.session = `מספר בין 0 ל-${MAX_SESSION}, או ריק לברירת המחדל`
    if (Number.isNaN(w)) next.week = `מספר בין 0 ל-${MAX_WEEK}, או ריק לברירת המחדל`
    if (note.trim().length > MAX_NOTE) next.note = `עד ${MAX_NOTE} תווים`
    setErrors(next)
    if (Object.keys(next).length) return

    const patch = {}
    if (s !== user.overrides.sessionLimitUsd) patch.sessionLimitUsd = s
    if (w !== user.overrides.weeklyLimitUsd) patch.weeklyLimitUsd = w
    if (blocked !== user.overrides.blocked) patch.blocked = blocked
    if (note.trim() !== (user.overrides.note || '')) patch.note = note.trim()
    if (!Object.keys(patch).length) {
      onClose()
      return
    }
    setBusy(true)
    try {
      const data = await saveUserLimit(user.id, patch)
      onSaved(data.user)
    } catch (err) {
      setErrors({ form: err.message })
      setBusy(false)
    }
  }

  return (
    <Dialog
      title={`מכסות של ${user.name}`}
      subtitle='ריק = ברירת המחדל מהלשונית "כללי". המכסה נמדדת בעלות משוערת; המשתמש רואה רק אחוזים.'
      onClose={onClose}
      dismissible={!busy}
      footer={(
        <>
          <Button variant="text" size="sm" onClick={onClose} disabled={busy}>ביטול</Button>
          <Button variant="filled" size="sm" icon="save" onClick={submit} loading={busy}>{busy ? 'שומר…' : 'שמור'}</Button>
        </>
      )}
    >
      <form className="flex flex-col gap-5" onSubmit={(e) => { e.preventDefault(); submit() }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <MoneyField label="מכסת סשן (5 שעות)" value={session} onChange={setSession} disabled={busy}
            placeholder={`ברירת מחדל: ${formatUsd(defaults.sessionLimitUsd)}`} error={errors.session} />
          <MoneyField label="מכסה שבועית" value={week} onChange={setWeek} disabled={busy}
            placeholder={`ברירת מחדל: ${formatUsd(defaults.weeklyLimitUsd)}`} error={errors.week} />
        </div>
        <Switch checked={blocked} onChange={setBlocked} disabled={busy} tone="error" label="חסום משימוש ב-AI"
          description="המשתמש לא יוכל לשלוח הודעות, ויראה שהשימוש שלו הושבת על ידי מנהל." />
        <div>
          <label htmlFor={noteId} className={FIELD_LABEL}>הערה פנימית</label>
          <textarea id={noteId} value={note} onChange={(e) => setNote(e.target.value)} disabled={busy} rows={3} maxLength={MAX_NOTE}
            className={fieldClasses({ kind: 'textarea', invalid: Boolean(errors.note) })} />
          <p className={FIELD_HINT}>גלויה למנהלים בלבד. {note.length}/{MAX_NOTE}</p>
        </div>
        {errors.form && <p role="alert" className="text-body-sm font-semibold text-error">{errors.form}</p>}
      </form>
    </Dialog>
  )
}
