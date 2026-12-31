'use client'

import { useId, useMemo, useState } from 'react'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import Notice from '@/components/ui/Notice'
import SelectMenu from '@/components/ui/SelectMenu'
import { FIELD_HINT, FIELD_LABEL, fieldClasses } from '@/components/ui/fieldStyles'
import { EFFORT_VALUES, ISSUE_TYPES, PRIORITIES, PROJECT_AREAS, PROJECT_STATUSES } from '@/lib/devhub/projectFields'
import { ACTION_FORMS, buildActionBody, expectedFromCurrent, resultSummary } from '@/lib/devhubActions/form'

const opts = (values) => values.map((v) => (typeof v === 'string' ? { value: v, label: v } : v))
const SELECTS = {
  kind: { label: 'סוג הפריט', options: [{ value: 'issue', label: 'איסוי' }, { value: 'pr', label: 'PR' }] },
  area: { label: 'תחום חדש', options: opts(PROJECT_AREAS) },
  recommendedArea: { label: 'התחום המומלץ', options: opts(PROJECT_AREAS) },
  status: { label: 'Status חדש', options: opts(PROJECT_STATUSES) },
  priority: { label: 'עדיפות חדשה', options: PRIORITIES.map((p) => ({ value: p.value, label: p.label, hint: p.value })) },
  effort: { label: 'Effort חדש', options: opts(EFFORT_VALUES) },
  issueType: { label: 'סוג חדש', options: opts(ISSUE_TYPES) },
  decision: { label: 'החלטה', options: [{ value: 'accept', label: 'אישור ההמלצה' }, { value: 'reject', label: 'דחיית ההמלצה' }] },
}
const TEXTS = {
  value: { label: 'תוכן התגובה' },
  repo: { label: 'מאגר', placeholder: 'otzaria', ltr: true },
  number: { label: 'מספר issue', placeholder: '1234', ltr: true, inputMode: 'numeric' },
  add: { label: 'תוויות להוספה (מופרדות בפסיק)', ltr: true },
  remove: { label: 'תוויות להסרה (מופרדות בפסיק)', ltr: true },
  assignee: { label: 'שם המשתמש ב-GitHub', ltr: true },
  targetRepo: { label: 'מאגר יעד', ltr: true },
  reportId: { label: 'מזהה הדיווח', ltr: true },
  milestone: { label: 'מספר Milestone (ריק = הסרה)', ltr: true, inputMode: 'numeric' },
  reference: { label: 'הפניה (מאגר#מספר)', placeholder: 'otzaria#123', ltr: true },
}
const newKey = () => (globalThis.crypto?.randomUUID?.() || `k-${Date.now()}-${Math.random().toString(36).slice(2)}`)

function TextField({ name, value, onChange, disabled }) {
  const id = useId()
  const t = TEXTS[name]
  return (
    <div className="min-w-0">
      <label htmlFor={id} className={FIELD_LABEL}>{t.label}</label>
      <input id={id} dir={t.ltr ? 'ltr' : undefined} inputMode={t.inputMode} disabled={disabled} placeholder={t.placeholder} value={value || ''}
        onChange={(e) => onChange(name, e.target.value)} className={fieldClasses()} />
    </div>
  )
}

/**
 * מסך הפעולות (כבוי כברירת מחדל): בחירת פעולה, היעד, הערך החדש, ו"הערך הנוכחי כפי שאתם רואים אותו" — השרת
 * משווה אותו למצב ב-GitHub ומחזיר "שונה בידי מישהו אחר" כשהוא לא תואם (ואז אפשר לאמץ את הערך הנוכחי ולנסות שוב).
 * "תוכנית" מחזירה בדיוק מה יישלח, בלי לשלוח. כל ההרשאות נבדקות בשרת; המסך הזה אינו שער הרשאה.
 * @param {{ dryRunOnly: boolean }} props
 */
export default function ActionConsole({ dryRunOnly }) {
  const [form, setForm] = useState({ action: 'set-area' })
  const [key, setKey] = useState(newKey)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const spec = ACTION_FORMS[form.action]
  const expectedId = useId()
  const set = (name, value) => { setForm((f) => ({ ...f, [name]: value })); setKey(newKey()); setResult(null) }
  const summary = useMemo(() => (result ? resultSummary(result.status, result.body) : null), [result])

  async function submit(dryRun) {
    setBusy(true)
    try {
      const res = await fetch('/api/developers/actions', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify(buildActionBody(form, { dryRun, idempotencyKey: key })),
      })
      let body = null
      try { body = await res.json() } catch { body = null }
      setResult({ status: res.status, body })
    } catch {
      setResult({ status: 0, body: { message: 'אין חיבור לשרת. נסו שוב.' } })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <Card padding="md" className="flex flex-col gap-4">
        <SelectMenu disabled={busy} label="פעולה" options={Object.entries(ACTION_FORMS).map(([value, f]) => ({ value, label: f.label }))} value={form.action}
          onChange={(v) => { if (v) { setForm({ action: v }); setResult(null); setKey(newKey()); setResult(null) } }} allLabel={null} labelSize="lg" />
        <div className="grid gap-4 md:grid-cols-2">
          {spec.fields.map((name) => (SELECTS[name]
            ? <SelectMenu disabled={busy} key={name} label={SELECTS[name].label} options={SELECTS[name].options} value={form[name] || null} onChange={(v) => set(name, v)} allLabel={null} labelSize="lg" placeholder="בחרו" />
            : <TextField disabled={busy} key={name} name={name} value={form[name]} onChange={set} />))}
        </div>
        {spec.expected === 'pair' ? (
          <div className="grid gap-4 md:grid-cols-2">
            <SelectMenu disabled={busy} label="התחום הנוכחי (כפי שמוצג)" options={opts(PROJECT_AREAS)} value={form.expectedArea || null} onChange={(v) => set('expectedArea', v || '')} allLabel="אין תחום" labelSize="lg" />
            <SelectMenu disabled={busy} label="ה-Status הנוכחי (כפי שמוצג)" options={opts(PROJECT_STATUSES)} value={form.expectedStatus || null} onChange={(v) => set('expectedStatus', v || '')} allLabel="אין Status" labelSize="lg" />
          </div>
        ) : (
          <div>
            <label htmlFor={expectedId} className={FIELD_LABEL}>הערך הנוכחי, כפי שאתם רואים אותו</label>
            <input disabled={busy} id={expectedId} value={form.expectedValue || ''} onChange={(e) => set('expectedValue', e.target.value)} className={fieldClasses()} aria-describedby={`${expectedId}-hint`} />
            <p id={`${expectedId}-hint`} className={FIELD_HINT}>
              {spec.expected === 'list' ? 'רשימה מופרדת בפסיק; ריק = אין.' : 'ריק = אין ערך.'} אם הערך ב-GitHub שונה — הפעולה לא תבוצע, ויוצג הערך הנוכחי.
            </p>
          </div>
        )}
        <div className="flex flex-wrap gap-3">
          <Button variant="tonal" icon="visibility" onClick={() => submit(true)} disabled={busy}>תוכנית (בלי לשלוח)</Button>
          <Button variant="filled" icon="check" onClick={() => submit(false)} disabled={busy || dryRunOnly} title={dryRunOnly ? 'מצב תוכנית בלבד פועל בשרת' : undefined}>ביצוע</Button>
        </div>
      </Card>

      {result && (
        <section aria-live="polite" className="flex flex-col gap-3">
          <Notice tone={summary.tone} role={null} title={summary.title}>
            {result.body?.result === 'done' && result.body.done?.length > 0 && <span>{result.body.done.join(' · ')}</span>}
            {result.status === 409 && result.body?.current !== undefined && (
              <span className="flex flex-wrap items-center gap-2">
                הערך הנוכחי ב-GitHub: <bdi dir="auto">{JSON.stringify(result.body.current)}</bdi>
                <Button variant="text" size="sm" onClick={() => { setForm((f) => ({ ...f, ...expectedFromCurrent(f.action, result.body.current) })); setKey(newKey()); setResult(null) }}>לאמץ ולבדוק שוב</Button>
              </span>
            )}
          </Notice>
          {result.body?.plan && (
            <pre dir="ltr" className="overflow-x-auto whitespace-pre-wrap rounded-(--radius-shape) bg-surface-container-lowest p-3 text-body-sm">{JSON.stringify(result.body.plan, null, 2)}</pre>
          )}
        </section>
      )}
    </div>
  )
}
