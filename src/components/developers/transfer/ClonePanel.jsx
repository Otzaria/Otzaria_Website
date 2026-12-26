'use client'

import { useState } from 'react'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import Notice from '@/components/ui/Notice'
import BlockersAndWarnings from './BlockersAndWarnings'

/**
 * שכפול issue: טיוטה לעריכה (כותרת וגוף) ותצוגה מקדימה של התוכנית (clone.buildClonePlan).
 * onPreview({title, body}) מבקש תוכנית חדשה לטיוטה; onExecute({digest}) מבצע — ה-digest מבטיח שמה שאושר הוא מה שהוצג.
 * @param {{ plan: object, digest?: string, onPreview?: (edits:{title:string, body:string}) => void, onExecute?: (a:{digest?:string}) => void, busy?: boolean, result?: {tone:'info'|'warning'|'error', message:string}|null }} props
 */
export default function ClonePanel({ plan, digest, onPreview, onExecute, busy = false, result = null }) {
  const [title, setTitle] = useState(plan.draft.title)
  const [body, setBody] = useState(plan.draft.body)
  const dirty = title !== plan.draft.title || body !== plan.draft.body
  const field = 'w-full rounded-(--radius-control) border border-outline-variant bg-surface px-3 py-2 text-body-md text-on-surface'
  return (
    <Card as="section" tone="raised" padding="md" className="flex flex-col gap-3" aria-label="שכפול issue">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-title-md text-on-surface">{plan.source.repo}#{plan.source.number} ← {plan.targetRepo}</h3>
        <Badge tone={plan.ok ? 'success' : 'error'}>{plan.ok ? 'אפשר לשכפל' : 'חסום'}</Badge>
      </div>
      <Notice tone="info">המקור נשאר פתוח, התגובות של אחרים לא מועתקות, והקשר למדווח לא עובר לשכפול (כדי שלא יישלחו הודעות כפולות). {plan.distinction}</Notice>
      <label className="flex flex-col gap-1 text-label-md text-on-surface">כותרת
        <input className={field} disabled={busy} value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1 text-label-md text-on-surface">גוף
        <textarea className={field} disabled={busy} rows={8} value={body} onChange={(e) => setBody(e.target.value)} />
      </label>
      <dl className="grid gap-1 text-body-sm text-on-surface">
        <div><dt className="inline font-medium">תוויות שיועתקו: </dt><dd className="inline">{plan.draft.labels.join(', ') || 'אין'}</dd></div>
        <div><dt className="inline font-medium">מטפלים: </dt><dd className="inline">{plan.draft.assignees.join(', ') || 'אין'}</dd></div>
        <div><dt className="inline font-medium">גרסת יעד: </dt><dd className="inline">{plan.draft.milestone?.title || 'לא נבחרה'}</dd></div>
      </dl>
      {(plan.dropped.labels.length > 0 || plan.dropped.assignees.length > 0) && (
        <ul className="list-disc ps-5 text-body-sm text-on-surface-variant" aria-label="מה לא הועתק">
          {plan.dropped.labels.map((l) => <li key={`l-${l.name}`}>תווית {l.name}: {l.reason}</li>)}
          {plan.dropped.assignees.map((a) => <li key={`a-${a.login}`}>מטפל {a.login}: {a.reason}</li>)}
        </ul>
      )}
      {dirty && <Notice tone="info">הטיוטה השתנתה. רעננו את התצוגה המקדימה לפני השכפול.</Notice>}
      <BlockersAndWarnings blockers={plan.blockers} warnings={plan.warnings} />
      {result && <Notice tone={result.tone} role={result.tone === 'error' ? 'alert' : 'status'}>{result.message}</Notice>}
      <div className="flex flex-wrap gap-2">
        {onPreview && <Button size="sm" variant="tonal" disabled={busy} onClick={() => onPreview({ title, body })}>רענן תצוגה מקדימה</Button>}
        {onExecute && <Button size="sm" variant="filled" loading={busy} disabled={!plan.ok || busy || dirty} onClick={() => onExecute({ digest })}>שכפלו</Button>}
      </div>
    </Card>
  )
}
