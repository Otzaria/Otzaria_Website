'use client'

import { useId } from 'react'
import Button from '@/components/ui/Button'
import CheckRow from '@/components/ui/CheckRow'
import { FIELD_HINT, FIELD_LABEL, fieldClasses } from '@/components/ui/fieldStyles'
import Notice from '@/components/ui/Notice'
import SelectMenu from '@/components/ui/SelectMenu'
import { REPORT_SOURCE_HE, RULE_ACTION_LABELS, RULE_ACTION_TYPES, SOURCE_HE } from '@/lib/devhub/automation/rulesView'
import { PRIORITIES, PROJECT_AREAS, PROJECT_STATUSES } from '@/lib/devhub/projectFields'

const opt = (list) => list.map((v) => ({ value: v, label: v }))
const toggle = (list, value) => (list.includes(value) ? list.filter((x) => x !== value) : [...list, value])

function Text({ id, label, hint, dir, value, onChange, disabled, type = 'text', ...rest }) {
  return (
    <div>
      <label htmlFor={id} className={FIELD_LABEL}>{label}</label>
      <input id={id} type={type} dir={dir} disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)} className={fieldClasses()} {...rest} />
      {hint && <p className={FIELD_HINT}>{hint}</p>}
    </div>
  )
}

function ActionEditor({ action, queues, onChange, onRemove, disabled, index }) {
  const queueOptions = Object.entries(queues).map(([q, v]) => ({ value: q, label: `${v.he} (route:${q})` }))
  return (
    <div role="group" aria-label={`פעולה ${index + 1}`} className="flex flex-col gap-3 rounded-(--radius-control) bg-surface-container p-3">
      <SelectMenu label="סוג הפעולה" options={RULE_ACTION_TYPES.map((t) => ({ value: t, label: RULE_ACTION_LABELS[t] }))} value={action.type} allLabel={null}
        onChange={(t) => onChange({ type: t })} disabled={disabled} labelSize="lg" />
      {action.type === 'routingQueue' && (
        <>
          <SelectMenu label="תור אחריות" options={queueOptions} value={action.queue || null} allLabel={null} placeholder={queueOptions.length ? 'בחרו תור' : 'לא הוגדרו תורים'}
            onChange={(q) => onChange({ ...action, queue: q || '' })} disabled={disabled || !queueOptions.length} labelSize="lg" />
          <p className={FIELD_HINT}>קובע אחראי ניתוב בתווית route:&lt;תור&gt;. אינו משייך מפתח מבצע: למשימה עדיין אפשר לקחת ולהקצות מפתח.</p>
        </>
      )}
      {action.type === 'assign' && (
        <Text id={`${index}-login`} label="שם המשתמש ב-GitHub של המפתח המבצע" dir="ltr" value={action.login || ''} disabled={disabled} onChange={(login) => onChange({ ...action, login })}
          hint="מפתח מבצע (assignee). ההקצאה תידלג אם אין לו הרשאה במאגרי הכלל." />
      )}
      {action.type === 'addLabel' && <Text id={`${index}-label`} label="שם התווית" dir="ltr" value={action.label || ''} disabled={disabled} onChange={(label) => onChange({ ...action, label })} />}
      {action.type === 'comment' && <div><label htmlFor={`comment-${index}`} className={FIELD_LABEL}>תוכן תגובה לאיסוי חדש</label><textarea id={`comment-${index}`} maxLength={2000} disabled={disabled} value={action.value || ''} onChange={(e) => onChange({ ...action, value: e.target.value })} className={fieldClasses({ kind: 'textarea' })} /><p className={FIELD_HINT}>תגובה פומבית בפריט, לא שליחה במייל ולא החלה על מלאי קיים.</p></div>}
      {action.type === 'setArea' && <SelectMenu label="תחום" options={opt(PROJECT_AREAS)} value={action.area || null} allLabel={null} placeholder="בחרו תחום" onChange={(area) => onChange({ ...action, area: area || '' })} disabled={disabled} labelSize="lg" />}
      {action.type === 'setPriority' && (
        <SelectMenu label="עדיפות" options={PRIORITIES.map((p) => ({ value: p.value, label: p.label }))} value={action.priority || null} allLabel={null} placeholder="בחרו עדיפות"
          onChange={(priority) => onChange({ ...action, priority: priority || '' })} disabled={disabled} labelSize="lg" />
      )}
      {action.type === 'setStatus' && <SelectMenu label="סטטוס" options={opt(PROJECT_STATUSES.filter((s) => s !== 'הושלם'))} value={action.status || null} allLabel={null} placeholder="בחרו סטטוס" onChange={(status) => onChange({ ...action, status: status || '' })} disabled={disabled} labelSize="lg" />}
      <div><Button variant="text" size="sm" onClick={onRemove} disabled={disabled}>הסרת הפעולה</Button></div>
    </div>
  )
}

/**
 * טופס יצירה / עריכה של כלל הקצאה. כלל חדש נוצר תמיד כבוי ובמצב תוכנית בלבד; הפעלה היא פעולה נפרדת ברשימה. האימות האמיתי בשרת
 * (שגיאותיו מוצגות כאן); כאן רק הזנה נוחה.
 * @param {{ draft: object, setDraft: (d: object) => void, queues: Record<string, {he:string, owners:string[]}>, isNew: boolean, busy?: boolean,
 *   errors?: string[], onSubmit: () => void, onCancel: () => void }} props
 */
export default function RuleForm({ draft, setDraft, queues, isNew, busy = false, errors = [], onSubmit, onCancel }) {
  const uid = useId()
  const set = (patch) => setDraft({ ...draft, ...patch })
  const setAction = (i, a) => set({ actions: draft.actions.map((x, j) => (j === i ? a : x)) })
  return (
    <form className="flex flex-col gap-4 rounded-(--radius-control) bg-surface-container-low p-4" aria-label={isNew ? 'כלל חדש' : `עריכת הכלל ${draft.id}`}
      onSubmit={(e) => { e.preventDefault(); onSubmit() }}>
      <h3 className="text-title-md text-on-surface">{isNew ? 'כלל חדש' : `עריכת הכלל ${draft.id}`}</h3>
      {isNew && <Notice tone="info" role={null}>כלל חדש נוצר כבוי ובמצב תוכנית בלבד. כדי שיפעל צריך להפעיל אותו ברשימה, ועדיין לא ייכתב דבר ל-GitHub כל עוד הוא או השרת במצב תוכנית בלבד.</Notice>}
      {errors.length > 0 && <Notice tone="error" role="alert" title="הכלל לא נשמר"><ul className="list-disc ps-5">{errors.map((e) => <li key={e}>{e}</li>)}</ul></Notice>}

      <div className="grid gap-4 sm:grid-cols-2">
        <Text id={`${uid}-id`} label="מזהה" dir="ltr" value={draft.id} disabled={busy || !isNew} onChange={(id) => set({ id })} hint="אנגלית קטנה, ספרות ומקפים" />
        <Text id={`${uid}-name`} label="שם" value={draft.name} disabled={busy} onChange={(name) => set({ name })} />
        <Text id={`${uid}-prio`} label="סדר (1 עד 1000, נמוך = קודם)" type="number" min={1} max={1000} value={draft.priority} disabled={busy} onChange={(priority) => set({ priority })} />
      </div>
      <div>
        <label htmlFor={`${uid}-desc`} className={FIELD_LABEL}>תיאור בעברית</label>
        <textarea id={`${uid}-desc`} rows={2} disabled={busy} value={draft.description} onChange={(e) => set({ description: e.target.value })} className={fieldClasses({ kind: 'textarea' })} />
      </div>

      <fieldset className="flex flex-col gap-3">
        <legend className="text-title-sm text-on-surface">תנאים (צריך לפחות אחד)</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Text id={`${uid}-repos`} label="מאגרים" dir="ltr" value={draft.repos} disabled={busy} onChange={(repos) => set({ repos })} hint="מופרדים בפסיק. הגבלה למאגרים מאפשרת למתחזק שלהם לנהל את הכלל." />
          <Text id={`${uid}-types`} label="סוג ה-issue" dir="ltr" value={draft.issueTypes} disabled={busy} onChange={(issueTypes) => set({ issueTypes })} hint="Bug, Feature, Task" />
          <Text id={`${uid}-any`} label="אחת מהתוויות" dir="ltr" value={draft.labelsAny} disabled={busy} onChange={(labelsAny) => set({ labelsAny })} />
          <Text id={`${uid}-all`} label="כל התוויות" dir="ltr" value={draft.labelsAll} disabled={busy} onChange={(labelsAll) => set({ labelsAll })} />
          <Text id={`${uid}-none`} label="בלי התוויות" dir="ltr" value={draft.labelsNone} disabled={busy} onChange={(labelsNone) => set({ labelsNone })} />
          <SelectMenu label="תחום" multiple options={opt(PROJECT_AREAS)} value={draft.areas} onChange={(areas) => set({ areas })} placeholder="ללא הגבלה" disabled={busy} labelSize="lg" />
        </div>
        <div role="group" aria-label="מקור הפריט" className="flex flex-wrap gap-x-4">
          {Object.entries(SOURCE_HE).map(([k, he]) => <CheckRow key={k} checked={draft.sources.includes(k)} disabled={busy} onChange={() => set({ sources: toggle(draft.sources, k) })}>מקור הפריט: {he}</CheckRow>)}
        </div>
        <div role="group" aria-label="מקור הדיווח" className="flex flex-wrap gap-x-4">
          {Object.entries(REPORT_SOURCE_HE).map(([k, he]) => <CheckRow key={k} checked={draft.reportSources.includes(k)} disabled={busy} onChange={() => set({ reportSources: toggle(draft.reportSources, k) })}>{he}</CheckRow>)}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-3">
        <legend className="text-title-sm text-on-surface">פעולות (עד שש)</legend>
        {draft.actions.map((a, i) => (
          <ActionEditor key={i} index={i} action={a} queues={queues} disabled={busy} onChange={(n) => setAction(i, n)} onRemove={() => set({ actions: draft.actions.filter((_, j) => j !== i) })} />
        ))}
        <div><Button variant="tonal" size="sm" disabled={busy || draft.actions.length >= 6} onClick={() => set({ actions: [...draft.actions, { type: 'addLabel', label: '' }] })}>הוספת פעולה</Button></div>
        <CheckRow checked={draft.stopOnMatch} disabled={busy} onChange={(stopOnMatch) => set({ stopOnMatch })}>לעצור את שאר הכללים כשהכלל הזה מתאים</CheckRow>
      </fieldset>

      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="filled" size="sm" loading={busy} disabled={busy}>{isNew ? 'יצירת הכלל' : 'שמירת השינויים'}</Button>
        <Button variant="text" size="sm" disabled={busy} onClick={onCancel}>ביטול</Button>
      </div>
    </form>
  )
}
