'use client'

import { useId, useMemo, useState } from 'react'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import EmptyState from '@/components/ui/EmptyState'
import Ltr from '@/components/ui/Ltr'
import Notice from '@/components/ui/Notice'
import { FIELD_HINT, FIELD_LABEL, fieldClasses } from '@/components/ui/fieldStyles'
import { addSuggestedQueues, describeQueues, serializeQueues, validateQueuesDraft } from '@/lib/devhub/automation/queueConfig'

export const QUEUES_FILE = 'src/data/developers/routing-queues.json'
const OWNER_STATUS = {
  'in-table': { tone: 'info', label: 'בטבלת המתחזקים (לא מאושר)' },
  unverified: { tone: 'warning', label: 'לא מאומת' },
}
let seq = 0
const newRow = (name = '', he = '', owners = '', description = '', repos = '', labels = '') => ({ id: `r${++seq}`, name, he, owners, description, repos, labels })
const splitOwners = (s) => String(s || '').split(/[\s,;]+/).filter(Boolean)

function rowsOf(queues) {
  return Object.entries(queues).map(([name, q]) => newRow(name, q.he, q.owners.join(', '), q.description || '', (q.repos || []).join(', '), (q.labels || []).join('\n')))
}

/** שורות הטיוטה ← אובייקט גולמי לאימות. שם ריק וכפול נתפסים כאן (אובייקט לא יכול להחזיק שני מפתחות זהים). */
export function rowsToDraft(rows) {
  const raw = {}
  const problems = []
  const seen = new Set()
  for (const r of rows) {
    const name = r.name.trim()
    if (!name && !r.he.trim() && !r.owners.trim() && !r.description?.trim() && !r.repos?.trim() && !r.labels?.trim()) continue
    if (!name) { problems.push({ queue: null, field: 'name', message: 'יש שורה בלי שם תור.' }); continue }
    if (seen.has(name)) { problems.push({ queue: name, field: 'name', message: 'שם תור כפול; השורה השנייה לא נכללת.' }); continue }
    seen.add(name)
    raw[name] = { he: r.he, owners: splitOwners(r.owners) }
    if (r.description?.trim()) raw[name].description = r.description.trim()
    if (r.repos?.trim()) raw[name].repos = splitOwners(r.repos)
    if (r.labels?.trim()) raw[name].labels = r.labels.split(/\r?\n/).map((v) => v.trim()).filter(Boolean)
  }
  return { raw, problems }
}

function QueueFields({ row, onChange, onRemove, candidates = {} }) {
  const id = useId()
  const suggestions = [...new Set(splitOwners(row.repos).flatMap((r) => candidates[r.toLowerCase()] || []))]
  return (
    <li className="flex flex-col gap-3 rounded-(--radius-control) border border-outline-variant p-4 md:grid md:grid-cols-[10rem_1fr_1.4fr_auto] md:items-start">
      <div>
        <label htmlFor={`${id}-n`} className={FIELD_LABEL}>שם התור</label>
        <input id={`${id}-n`} dir="ltr" value={row.name} onChange={(e) => onChange({ name: e.target.value })} className={fieldClasses()} placeholder="library-data" />
      </div>
      <div>
        <label htmlFor={`${id}-h`} className={FIELD_LABEL}>שם בעברית</label>
        <input id={`${id}-h`} value={row.he} onChange={(e) => onChange({ he: e.target.value })} className={fieldClasses()} />
      </div>
      <div>
        <label htmlFor={`${id}-o`} className={FIELD_LABEL}>בעלים (שמות משתמש ב-GitHub, מופרדים בפסיק)</label>
        <input id={`${id}-o`} dir="ltr" value={row.owners} onChange={(e) => onChange({ owners: e.target.value })} className={fieldClasses()} />
      </div>
      <div className="md:pt-9"><Button type="button" variant="text" icon="delete" onClick={onRemove}>הסר</Button></div>
      <div className="md:col-span-4 grid gap-3 md:grid-cols-2">
        <div className="md:col-span-2"><label htmlFor={`${id}-d`} className={FIELD_LABEL}>תחום אחריות וייעוד</label><input id={`${id}-d`} value={row.description || ''} onChange={(e) => onChange({ description: e.target.value })} className={fieldClasses()} /></div>
        <div><label htmlFor={`${id}-r`} className={FIELD_LABEL}>מאגרים ציבוריים מהקטלוג (מופרדים בפסיק)</label><textarea id={`${id}-r`} dir="ltr" rows={2} value={row.repos || ''} onChange={(e) => onChange({ repos: e.target.value })} className={fieldClasses({ kind: 'textarea' })} /></div>
        <div><label htmlFor={`${id}-l`} className={FIELD_LABEL}>תוויות ניתוב (אחת בשורה)</label><textarea id={`${id}-l`} dir="ltr" rows={2} value={row.labels || ''} onChange={(e) => onChange({ labels: e.target.value })} className={fieldClasses({ kind: 'textarea' })} /></div>
        {suggestions.length > 0 && <p className="md:col-span-2 text-body-sm text-on-surface-variant">מועמדים לבדיקה לפי פעילות במאגרים (כולל מחברי PR ומשויכים): <Ltr>{suggestions.join(', ')}</Ltr>. לא נקבעו כאחראים.</p>}
      </div>
    </li>
  )
}

/**
 * מסך ניהול תורי האחריות: מנהל כללי שומר תצורה מאומתת במסד הנתונים עם בקרת גרסאות.
 * למפתחים נשאר ייצוא טיוטה מנורמלת ל-PR של ברירות המחדל; האתר אינו כותב לקובץ בריפו.
 * @param {{ current: Record<string,{he:string, owners:string[]}>, fileProblems: {queue:string|null, field:string, message:string}[],
 *   catalogLogins: string[], org?: string, repo?: string, branch?: string }} props
 */
export default function QueueConfigScreen({ current, fileProblems = [], catalogLogins = [], org = 'Otzaria', repo = 'Otzaria_Website', branch = 'master', canSave = false, version = null, storageUnavailable = false, suggested = {}, candidates = {} }) {
  const known = useMemo(() => new Set(catalogLogins.map((l) => l.toLowerCase())), [catalogLogins])
  const [rows, setRows] = useState(() => rowsOf(current))
  const [copied, setCopied] = useState('')
  const [saved, setSaved] = useState(current)
  const [savedVersion, setSavedVersion] = useState(version)
  const [saving, setSaving] = useState(false)
  const initial = useMemo(() => serializeQueues(saved), [saved])

  const { raw, problems: rowProblems } = useMemo(() => rowsToDraft(rows), [rows])
  const { queues, problems: draftProblems } = useMemo(() => validateQueuesDraft(raw), [raw])
  const problems = [...rowProblems, ...draftProblems]
  const text = useMemo(() => serializeQueues(queues), [queues])
  const changed = text !== initial
  const currentRows = useMemo(() => describeQueues(saved, { catalogLogins: known }), [saved, known])
  const draftRows = useMemo(() => describeQueues(queues, { catalogLogins: known }), [queues, known])
  const unverified = draftRows.flatMap((r) => r.owners.filter((o) => o.status === 'unverified').map((o) => `${o.login} (${r.name})`))
  const fileUrl = `https://github.com/${org}/${repo}/edit/${branch}/${QUEUES_FILE}`

  const patch = (id, p) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...p } : r)))
  async function copy() {
    try { await navigator.clipboard.writeText(text); setCopied('הועתק. הדביקו בקובץ ופתחו PR.') } catch { setCopied('ההעתקה נכשלה. סמנו את הטקסט והעתיקו ידנית.') }
  }

  async function save() {
    if (!canSave || saving || !changed || problems.length) return
    setSaving(true)
    try {
      const res = await fetch('/api/developers/automation/rules', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'save-queues', queues, expectedVersion: savedVersion }) })
      const body = await res.json()
      if (!res.ok || !body.ok) {
        setCopied(res.status === 409 ? 'התורים השתנו במקביל. רעננו לפני שמירה נוספת.' : 'השמירה נכשלה; נדרש מנהל כללי עם חשבון GitHub מקושר.')
        return
      }
      setSaved(body.queues)
      setSavedVersion(body.version)
      setCopied('התורים נשמרו וייכנסו לשימוש ללא פריסה.')
    } catch { setCopied('לא ניתן לאמת שמירה; רעננו ובדקו לפני ניסיון נוסף.') }
    finally { setSaving(false) }
  }

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="qc-what" className="flex flex-col gap-2">
        <h2 id="qc-what" className="text-title-lg text-on-surface">תורי אחריות לניתוב</h2>
        <p className="text-body-md">תור אחריות הוא שם (למשל <Ltr className="font-mono">library-data</Ltr>) שמקבץ סוג עבודה ואת מי שאחראי עליו. כלל הקצאה יכול לנתב פריט לתור (תווית <Ltr className="font-mono">route:&lt;תור&gt;</Ltr>) בלי לשייך אותו למפתח, והפריט נשאר ברשימת המשימות הפנויות.</p>
        <p className="text-body-sm text-on-surface-variant">ברירת המחדל נמצאת בקובץ <Ltr className="font-mono">{QUEUES_FILE}</Ltr>. מנהל כללי יכול לשמור תצורה באתר; מפתחים יכולים להכין שינוי ל-PR. המאגרים והתוויות ממופים כהצעה. ניתוב מפורש גובר על תווית תחום ועל מאגר ברירת המחדל; המיפוי אינו יוצר תוויות ואינו משייך מפתחים. יש למלא את האחראים לאחר אימות.</p>
      </section>

      {storageUnavailable && <Notice tone="warning" title="התצורה השמורה אינה זמינה">מוצגות ברירות המחדל בלבד; שמירה אינה זמינה כרגע.</Notice>}
      {fileProblems.length > 0 && (
        <Notice tone="error" title="הקובץ הנוכחי כולל ערכים שהאתר מתעלם מהם" role="alert">
          <ul className="list-disc ps-5">{fileProblems.map((p, i) => <li key={i}>{p.queue ? <><Ltr className="font-mono">{p.queue}</Ltr>: </> : null}{p.message}</li>)}</ul>
        </Notice>
      )}

      <section aria-labelledby="qc-current" className="flex flex-col gap-2">
        <h2 id="qc-current" className="text-title-lg text-on-surface">מה נטען באתר עכשיו</h2>
        {currentRows.length === 0 ? (
          <EmptyState as="h3" tone="plain" icon="inbox" title="לא הוגדרו תורים"
            description={<>הקובץ ריק בכוונה: אף אחד לא נרשם כאחראי על תור, ולכן כלל הקצאה שמנתב לתור לא ימצא יעד. כדי להגדיר, הוסיפו תור בטיוטה שמתחת והעבירו אותה ל-PR. לא מוסיפים שמות שלא אושרו.</>} />
        ) : (
          <ul className="flex flex-col gap-2" aria-label="תורים נוכחיים">
            {currentRows.map((r) => <QueueRow key={r.name} r={r} />)}
          </ul>
        )}
      </section>

      <section aria-labelledby="qc-draft" className="flex flex-col gap-3">
        <h2 id="qc-draft" className="text-title-lg text-on-surface">טיוטה לעריכה</h2>
        {Object.keys(suggested).length > 0 && <div><Button type="button" variant="outlined" onClick={() => setRows(rowsOf(addSuggestedQueues(queues, suggested)))}>השלמת מיפוי ברירת המחדל (שמירת האחראים הקיימים)</Button></div>}
        <ul className="flex flex-col gap-3" aria-label="שורות הטיוטה">
          {rows.map((r) => <QueueFields key={r.id} row={r} candidates={candidates} onChange={(p) => patch(r.id, p)} onRemove={() => setRows((rs) => rs.filter((x) => x.id !== r.id))} />)}
        </ul>
        <div><Button type="button" variant="outlined" icon="add" onClick={() => setRows((rs) => [...rs, newRow()])}>הוספת תור</Button></div>

        {problems.length > 0 ? (
          <Notice tone="warning" title={`${problems.length} הערות לטיוטה`} role="status">
            <ul className="list-disc ps-5">{problems.map((p, i) => <li key={i}>{p.queue ? <><Ltr className="font-mono">{p.queue}</Ltr>: </> : null}{p.message}</li>)}</ul>
          </Notice>
        ) : <p className="text-body-sm text-on-surface-variant">הטיוטה תקינה.</p>}
        {unverified.length > 0 && (
          <Notice tone="info" title="בעלים שלא אומתו">
            <p>{unverified.join(', ')}. לפני שמגישים: לוודא מול המתחזק שהשם נכון ושיש לו הרשאה במאגרים שהתור מנתב אליהם.</p>
          </Notice>
        )}
      </section>

      <section aria-labelledby="qc-out" className="flex flex-col gap-2">
        <h2 id="qc-out" className="text-title-lg text-on-surface">הטקסט להעתקה</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={changed ? 'warning' : 'neutral'}>{changed ? 'שונה מהקובץ הנוכחי' : 'זהה לקובץ הנוכחי'}</Badge>
        </div>
        <label htmlFor="qc-text" className={FIELD_LABEL}>תוכן <Ltr className="font-mono">routing-queues.json</Ltr></label>
        <textarea id="qc-text" readOnly dir="ltr" rows={Math.min(18, text.split('\n').length + 1)} value={text} className={`${fieldClasses({ kind: 'textarea' })} font-mono`} />
        <p className={FIELD_HINT}>לאחר ההעתקה אפשר לעדכן את ברירות המחדל ב-PR; תצורה שכבר נשמרה באתר גוברת עליהן גם לאחר פריסה.</p>
        <div className="flex flex-wrap gap-2">
          {canSave && <Button type="button" variant="filled" onClick={save} disabled={saving || !changed || problems.length > 0}>{saving ? 'שומר…' : 'שמירת תורים באתר'}</Button>}
          <Button type="button" variant="filled" icon="content_copy" onClick={copy} disabled={!changed || problems.some((p) => p.field === 'root')}>העתקה</Button>
          <Button href={fileUrl} variant="outlined" iconEnd="open_in_new" external>עריכת הקובץ ב-GitHub</Button>
        </div>
        <p role="status" className="text-body-sm">{copied}</p>
      </section>
    </div>
  )
}

function QueueRow({ r }) {
  return (
    <li className="rounded-(--radius-control) border border-outline-variant p-3">
      <p className="text-title-sm text-on-surface">{r.he} <Ltr className="font-mono text-body-sm text-on-surface-variant">({r.name})</Ltr></p>
      {r.description && <p className="text-body-sm">{r.description}</p>}
      {(r.repos.length > 0 || r.labels.length > 0) && <p className="text-body-sm text-on-surface-variant">{r.repos.length} מאגרים · {r.labels.length} תוויות ניתוב</p>}
      {r.ownerless ? <p className="text-body-sm text-on-surface-variant">אין בעלים: התור לא מקצה אף אחד.</p> : (
        <ul className="mt-1 flex flex-wrap gap-2" aria-label={`בעלי התור ${r.he}`}>
          {r.owners.map((o) => <li key={o.login}><Badge tone={OWNER_STATUS[o.status].tone}><Ltr className="font-mono">{o.login}</Ltr>{`: ${OWNER_STATUS[o.status].label}`}</Badge></li>)}
        </ul>
      )}
    </li>
  )
}
