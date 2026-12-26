'use client'

import { useId, useMemo, useState } from 'react'
import { cardClasses } from '@/components/ui/Card'
import Switch from '@/components/ui/Switch'
import { FIELD_ERROR, FIELD_HINT, FIELD_LABEL, fieldClasses } from '@/components/ui/fieldStyles'
import { parseMoneyInput } from '@/lib/ai/adminFormat'
import MoneyField from './MoneyField'
import SaveBar from './SaveBar'

const fromSettings = (s) => ({
  webTools: s.webTools,
  githubTools: s.githubTools,
  session: String(s.defaultSessionLimitUsd),
  week: String(s.defaultWeeklyLimitUsd),
  budget: String(s.monthlyBudgetUsd),
  extraInstructions: s.extraInstructions || '',
})
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/**
 * לשונית "כללי": כלי רשת וכלי GitHub, מכסות ברירת המחדל, התקרה החודשית והוראות נוספות למודל.
 * נשמר רק מה שהשתנה (השרת רושם ביומן מה השתנה).
 * @param {{ settings: any, onSave: (patch: object) => Promise<any> }} props
 */
export default function GeneralTab({ settings, onSave }) {
  const id = useId()
  const caps = settings.caps
  const saved = useMemo(() => fromSettings(settings), [settings])
  const [form, setForm] = useState(saved)
  const [base, setBase] = useState(saved)
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [justSaved, setJustSaved] = useState(false)

  if (!same(saved, base)) {
    setBase(saved)
    setForm(saved)
  }

  const set = (key) => (value) => {
    setForm((f) => ({ ...f, [key]: value }))
    setErrors((e) => ({ ...e, [key]: undefined }))
    setJustSaved(false)
    setError(null)
  }
  const dirty = !same(form, saved)

  const save = async () => {
    const session = parseMoneyInput(form.session, caps.sessionUsd)
    const week = parseMoneyInput(form.week, caps.weeklyUsd)
    const budget = parseMoneyInput(form.budget, caps.monthlyBudgetUsd)
    const next = {}
    const bad = (v) => v === null || Number.isNaN(v)
    if (bad(session)) next.session = `מספר בין 0 ל-${caps.sessionUsd}`
    if (bad(week)) next.week = `מספר בין 0 ל-${caps.weeklyUsd}`
    if (bad(budget)) next.budget = `מספר בין 0 ל-${caps.monthlyBudgetUsd} (0 = ללא תקרה)`
    if (form.extraInstructions.trim().length > caps.extraInstructions) next.extraInstructions = `עד ${caps.extraInstructions} תווים`
    setErrors(next)
    if (Object.keys(next).length) {
      setError('יש שדות שגויים — תקנו אותם ונסו שוב.')
      return
    }
    const patch = {}
    if (form.webTools !== saved.webTools) patch.webTools = form.webTools
    if (form.githubTools !== saved.githubTools) patch.githubTools = form.githubTools
    if (form.session !== saved.session) patch.defaultSessionLimitUsd = session
    if (form.week !== saved.week) patch.defaultWeeklyLimitUsd = week
    if (form.budget !== saved.budget) patch.monthlyBudgetUsd = budget
    if (form.extraInstructions !== saved.extraInstructions) patch.extraInstructions = form.extraInstructions
    setBusy(true)
    setError(null)
    try {
      const fresh = await onSave(patch)
      const nextForm = fromSettings(fresh)
      setBase(nextForm)
      setForm(nextForm)
      setJustSaved(true)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const weekBelowSession = (() => {
    const s = parseMoneyInput(form.session, caps.sessionUsd)
    const w = parseMoneyInput(form.week, caps.weeklyUsd)
    return typeof s === 'number' && typeof w === 'number' && !Number.isNaN(s) && !Number.isNaN(w) && w < s
  })()

  return (
    <div className="flex flex-col gap-4">
      <section aria-labelledby={`${id}-tools`} className={cardClasses({ padding: 'md', className: 'flex flex-col gap-2' })}>
        <h2 id={`${id}-tools`} className="text-title-md text-on-surface">כלים</h2>
        <Switch checked={form.webTools} onChange={set('webTools')} disabled={busy} label="חיפוש וקריאת דפים ברשת"
          description="המודל יכול לחפש ברשת ולקרוא דפים כדי לענות. כל חיפוש עולה כסף (10 דולר ל-1,000 חיפושים) ונספר במכסה." />
        <Switch checked={form.githubTools} onChange={set('githubTools')} disabled={busy} label="כלי GitHub"
          description="קריאה ממאגרי הארגון, והצעת שינויים (קומיט / PR) שמחכים לאישור של משתמש. המאגרים הפרטיים — בלשונית &quot;מאגרים&quot;." />
      </section>

      <section aria-labelledby={`${id}-limits`} className={cardClasses({ padding: 'md', className: 'flex flex-col gap-4' })}>
        <div>
          <h2 id={`${id}-limits`} className="text-title-md text-on-surface">מכסות ותקרה</h2>
          <p className={FIELD_HINT}>ברירת המחדל לכל משתמש בלי מכסה אישית (בלשונית &quot;משתמשים ומכסות&quot;). הסכומים — עלות משוערת בדולרים.</p>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          <MoneyField label="מכסת סשן (5 שעות)" value={form.session} onChange={set('session')} disabled={busy} error={errors.session} />
          <MoneyField label="מכסה שבועית" value={form.week} onChange={set('week')} disabled={busy} error={errors.week}
            hint={weekBelowSession ? 'המכסה השבועית קטנה ממכסת הסשן — בפועל היא זו שתגביל.' : undefined} />
          <MoneyField label="תקרה חודשית (כל המשתמשים)" value={form.budget} onChange={set('budget')} disabled={busy} error={errors.budget}
            hint="כשהתקרה נוצלה — הצ'אט נחסם לכולם עד החודש הבא. 0 = ללא תקרה." />
        </div>
      </section>

      <section aria-labelledby={`${id}-extra`} className={cardClasses({ padding: 'md', className: 'flex flex-col gap-2' })}>
        <h2 id={`${id}-extra`} className="text-title-md text-on-surface">הוראות נוספות למודל</h2>
        <div>
          <label htmlFor={`${id}-extra-input`} className={FIELD_LABEL}>הוראות שנוספות להנחיית המערכת בכל שיחה</label>
          <textarea
            id={`${id}-extra-input`}
            value={form.extraInstructions}
            onChange={(e) => set('extraInstructions')(e.target.value)}
            disabled={busy}
            rows={6}
            aria-invalid={errors.extraInstructions ? true : undefined}
            aria-describedby={`${id}-extra-hint${errors.extraInstructions ? ` ${id}-extra-error` : ''}`}
            className={fieldClasses({ kind: 'textarea', invalid: Boolean(errors.extraInstructions) })}
          />
          <p id={`${id}-extra-hint`} className={FIELD_HINT}>
            למשל סגנון תשובה או הקשר על הפרויקט. גלויות לכל מי שמשתמש בצ&apos;אט (המודל עלול לצטט אותן) — לא לכתוב כאן סודות.
            {' '}<span className="tabular-nums">{form.extraInstructions.length.toLocaleString('en-US')}/{caps.extraInstructions.toLocaleString('en-US')}</span>
          </p>
          {errors.extraInstructions && <p id={`${id}-extra-error`} role="alert" className={FIELD_ERROR}>{errors.extraInstructions}</p>}
        </div>
      </section>

      <SaveBar dirty={dirty} busy={busy} onSave={save} onReset={() => { setForm(saved); setErrors({}); setError(null) }} error={error} saved={justSaved} />
    </div>
  )
}
