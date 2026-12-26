'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { useHebrewLabel } from '@/components/developers/LabelName'
import TakeTaskButton from '@/components/developers/automation/TakeTaskButton'
import Button from '@/components/ui/Button'
import { FIELD_HINT, FIELD_LABEL, fieldClasses } from '@/components/ui/fieldStyles'
import Notice from '@/components/ui/Notice'
import SelectMenu from '@/components/ui/SelectMenu'
import { EFFORT_LABELS, ISSUE_TYPE_LABELS } from '@/lib/devhub/hub/labels'
import {
  ACTIONS_ENDPOINT, INLINE_ACTIONS, availableActions, buildInlineBody, describeInlineResult, isSensitive, selectOptions, takeActionFor, validateInlineInput,
} from '@/lib/devhub/hub/inlineActions'

const newKey = () => (globalThis.crypto?.randomUUID?.() || `k-${Date.now()}-${Math.random().toString(36).slice(2)}`)
const LABELS = { effort: EFFORT_LABELS, issueType: ISSUE_TYPE_LABELS }
const PLAN_ONLY = 'השרת במצב תוכנית בלבד: לא בוצע שינוי ב-GitHub. כך זה ייראה כשהכתיבה תופעל.'

function PlanList({ plan }) {
  return (
    <div className="flex flex-col gap-2">
      <ul className="list-disc ps-5 text-body-sm">
        {plan.map((s, i) => <li key={`${s.description}-${i}`}>{s.description || 'שלב'}</li>)}
      </ul>
      <details className="text-label-md text-on-surface-variant">
        <summary className="cursor-pointer rounded">פירוט טכני מדויק של מה יישלח</summary>
        <pre dir="ltr" className="mt-1 overflow-x-auto whitespace-pre-wrap rounded-(--radius-shape) bg-surface-container-lowest p-2 text-body-sm">{JSON.stringify(plan, null, 2)}</pre>
      </details>
    </div>
  )
}

/**
 * ניהול ישיר של פריט (§28) בתוך הרשימה והחלונית, בלי מעבר למסך פעולות נפרד: לקיחה / שחרור, ושינוי מטפלים, תגיות, סוג,
 * עדיפות, Effort, סטטוס, תחום, גרסת יעד, לוח עבודה והפניה ל-PR / issue.
 *  - שינוי רגיש (מטפלים, תגיות, סטטוס, גרסה, לוח, קישור): קודם תצוגה מקדימה (dry-run — מה יישלח בדיוק), ורק באישור מפורש — ביצוע.
 *  - כל בקשה נושאת את "הערך הנוכחי כפי שהוצג" (expected): אם מישהו אחר שינה — 409, הודעה בעברית, והנתונים מתרעננים.
 *  - אחרי הצלחה: הפריט מתעדכן מיד בתצוגה (onApplied) והנתונים נטענים מחדש מ-GitHub (onRefresh).
 * הממשק אינו שער הרשאה: השרת בודק תפקיד, חשבון מקושר, הרשאה במאגר, מתג כל פעולה ו-idempotency.
 *
 * @param {{ item: object, milestones?: {number:number,title:string}[], viewerLogin?: string|null, actionsEnabled?: boolean, takeEnabled?: boolean,
 *   onApplied?: (item: object, actionId: string, input: object) => void, onRefresh?: () => void }} props
 */
export default function InlineActionPanel({ item, milestones = [], viewerLogin = null, actionsEnabled = false, takeEnabled = false, onApplied, onRefresh }) {
  const [actionId, setActionId] = useState(null)
  const [input, setInput] = useState({})
  const [key, setKey] = useState(newKey)
  const [phase, setPhase] = useState('edit')
  const [plan, setPlan] = useState(null)
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const confirmRef = useRef(null)
  const textId = useId()
  const heLabel = useHebrewLabel()
  const actions = availableActions(item, { actionsEnabled })
  const takeAction = takeEnabled ? takeActionFor(item, viewerLogin) : null
  const spec = actionId ? INLINE_ACTIONS[actionId] : null

  useEffect(() => { if (phase === 'confirm') confirmRef.current?.focus() }, [phase])

  const edit = (patch) => { setInput((v) => ({ ...v, ...patch })); setKey(newKey()); setPhase('edit'); setPlan(null); setResult(null) }
  const pickAction = (id) => { setActionId(id || null); setInput({}); setKey(newKey()); setPhase('edit'); setPlan(null); setResult(null) }

  async function send(dryRun) {
    setBusy(true)
    try {
      const res = await fetch(ACTIONS_ENDPOINT, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify(buildInlineBody(item, actionId, input, { idempotencyKey: key, dryRun })),
      })
      let body = null
      try { body = await res.json() } catch { body = null }
      return describeInlineResult(res.status, body)
    } catch {
      return describeInlineResult(0, null)
    } finally {
      setBusy(false)
    }
  }

  function finish(r) {
    setPhase('edit')
    setPlan(null)
    if (r.kind === 'plan') { setResult({ ...r, kind: 'plan-only', title: PLAN_ONLY }); return }
    setResult(r)
    // הצלחה: הפריט מתעדכן מיד (onApplied), ואז הנתונים נטענים מחדש מ-GitHub; התנגשות: רק טעינה מחדש (הערך כבר שונה שם)
    if (r.kind === 'done' || r.kind === 'noop') { onApplied?.(item, actionId, input); setKey(newKey()); onRefresh?.() }
    else if (r.refresh) onRefresh?.()
  }

  async function submit() {
    const v = validateInlineInput(actionId, input, item)
    if (!v.ok) { setResult({ kind: 'error', tone: 'error', title: v.error }); return }
    if (isSensitive(actionId)) {
      const r = await send(true)
      if (r.kind === 'plan') { setPlan(r.plan); setResult(null); setPhase('confirm') } else finish(r)
    } else finish(await send(false))
  }

  const labelOptions = (item.labels || []).map((l) => { const he = heLabel(l); return he ? { value: l, label: he, hint: l } : { value: l, label: l } })
  const milestoneOptions = milestones.map((m) => ({ value: String(m.number), label: m.title }))

  return (
    <div className="flex flex-col gap-3" role="group" aria-label="ניהול הפריט">
      {takeAction && takeAction.id !== 'none' && (
        <TakeTaskButton repo={item.repo} number={item.number} action={takeAction}
          onChanged={() => { onApplied?.(item, takeAction.id === 'release' ? 'release' : 'take', {}); onRefresh?.() }} />
      )}
      {actions.length === 0 ? (
        !takeAction && <p className="text-body-sm text-on-surface-variant">{item.kind === 'pr' ? 'מיזוג, סקירה ו-Diff נשארים ב-GitHub.' : 'פעולות הניהול אינן פעילות באתר.'}</p>
      ) : (
        <>
          <SelectMenu label="פעולת ניהול" options={actions.map((id) => ({ value: id, label: INLINE_ACTIONS[id].label }))} value={actionId} onChange={pickAction}
            allLabel={null} placeholder="בחרו פעולה" disabled={busy} labelSize="lg" />
          {spec && (
            <div className="flex flex-col gap-3">
              {spec.input === 'login' && (
                <div>
                  <label htmlFor={`${textId}-login`} className={FIELD_LABEL}>שם המשתמש ב-GitHub</label>
                  <input id={`${textId}-login`} dir="ltr" disabled={busy} value={input.login || ''} onChange={(e) => edit({ login: e.target.value })} className={fieldClasses()} />
                </div>
              )}
              {spec.input === 'assignee' && (
                <SelectMenu label="המטפל להסרה" options={(item.assignees || []).map((a) => ({ value: a, label: a }))} value={input.assignee || null} onChange={(v) => edit({ assignee: v || '' })}
                  allLabel={null} placeholder="בחרו מטפל" disabled={busy} labelSize="lg" />
              )}
              {spec.input === 'labels' && (
                <>
                  <div>
                    <label htmlFor={`${textId}-add`} className={FIELD_LABEL}>תגיות להוספה (מופרדות בפסיק)</label>
                    <input id={`${textId}-add`} dir="ltr" disabled={busy} value={input.labelsAdd || ''} onChange={(e) => edit({ labelsAdd: e.target.value })} className={fieldClasses()} />
                  </div>
                  <SelectMenu label="תגיות להסרה" multiple options={labelOptions} value={input.labelsRemove || []} onChange={(v) => edit({ labelsRemove: v })} placeholder="ללא" disabled={busy || !labelOptions.length} labelSize="lg" />
                </>
              )}
              {spec.input === 'select' && (
                <SelectMenu label="ערך חדש" options={selectOptions(actionId, LABELS)} value={input.value || null} onChange={(v) => edit({ value: v || '' })} allLabel={null} placeholder="בחרו" disabled={busy} labelSize="lg" />
              )}
              {spec.input === 'milestone' && (
                <SelectMenu label="גרסת יעד" options={milestoneOptions} value={input.milestone === undefined ? null : String(input.milestone ?? '')} allLabel="ללא גרסת יעד"
                  onChange={(v) => edit({ milestone: v === '' || v == null ? null : Number(v) })} placeholder="בחרו" disabled={busy} labelSize="lg" />
              )}
              {spec.input === 'reference' && (
                <div>
                  <label htmlFor={`${textId}-ref`} className={FIELD_LABEL}>הפניה (מאגר#מספר)</label>
                  <input id={`${textId}-ref`} dir="ltr" placeholder="otzaria#123" disabled={busy} value={input.reference || ''} onChange={(e) => edit({ reference: e.target.value })} className={fieldClasses()} />
                </div>
              )}
              {spec.hint && <p className={FIELD_HINT}>{spec.hint}</p>}
              {phase === 'edit' && (
                <div>
                  <Button variant="filled" size="sm" loading={busy} disabled={busy} onClick={submit}>{isSensitive(actionId) ? 'תצוגה מקדימה' : 'שמירה'}</Button>
                </div>
              )}
            </div>
          )}

          {phase === 'confirm' && plan && (
            <div ref={confirmRef} tabIndex={-1} role="group" aria-label="אישור לפני ביצוע" className="flex flex-col gap-3 rounded-(--radius-control) bg-surface-container p-3 outline-none">
              <p className="text-title-sm text-on-surface">תצוגה מקדימה: זה מה שיישלח ל-GitHub</p>
              <PlanList plan={plan} />
              <div className="flex flex-wrap gap-2">
                <Button variant="filled" size="sm" loading={busy} disabled={busy} onClick={async () => finish(await send(false))}>אישור וביצוע</Button>
                <Button variant="text" size="sm" disabled={busy} onClick={() => { setPhase('edit'); setPlan(null) }}>חזרה לעריכה</Button>
              </div>
            </div>
          )}
        </>
      )}

      {result && (
        <Notice tone={result.tone === 'error' ? 'error' : result.tone === 'warning' ? 'warning' : 'info'} role={result.tone === 'error' ? 'alert' : 'status'} title={result.title}>
          {result.kind === 'done' && result.done?.length > 0 && <span>{result.done.join(' · ')}</span>}
          {result.kind === 'conflict' && result.current !== undefined && <span>הערך הנוכחי ב-GitHub: <bdi dir="auto">{Array.isArray(result.current) ? result.current.join(', ') || 'ריק' : String(result.current ?? 'ריק')}</bdi></span>}
          {result.kind === 'plan-only' && result.plan?.length > 0 && <PlanList plan={result.plan} />}
        </Notice>
      )}
    </div>
  )
}
