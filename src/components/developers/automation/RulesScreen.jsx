'use client'

import { useCallback, useEffect, useState } from 'react'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import CheckRow from '@/components/ui/CheckRow'
import ConfirmDialog from '@/components/ui/ConfirmDialog'
import EmptyState from '@/components/ui/EmptyState'
import Ltr from '@/components/ui/Ltr'
import Notice from '@/components/ui/Notice'
import RuleForm from './RuleForm'
import { describeAction, describeAudit, describeConditions, draftToRule, emptyDraft, ruleStatus, ruleToDraft } from '@/lib/devhub/automation/rulesView'

export const RULES_ENDPOINT = '/api/developers/automation/rules'
const STATUS_TONE = { off: 'neutral', dry: 'info', 'dry-global': 'info', live: 'warning' }

async function post(body) {
  try {
    const res = await fetch(RULES_ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(body) })
    let json = null
    try { json = await res.json() } catch { json = null }
    return { status: res.status, body: json || { ok: false, message: 'תשובה לא תקינה מהשרת.' } }
  } catch {
    return { status: 0, body: { ok: false, message: 'אין חיבור לשרת. בדקו את החיבור ונסו שוב.' } }
  }
}

export function PreviewView({ preview, title }) {
  const skipped = preview.items.flatMap((i) => i.skipped.map((s) => ({ ...s, itemKey: i.itemKey })))
  const byReason = skipped.reduce((m, s) => m.set(s.he, (m.get(s.he) || 0) + 1), new Map())
  return (
    <div className="flex flex-col gap-3" role="group" aria-label={title}>
      <p className="text-title-sm text-on-surface">{title}</p>
      <ul className="flex flex-wrap gap-x-6 gap-y-1 text-body-md">
        <li>פריטים שנבדקו: {preview.totals.items}</li>
        <li>פריטים שמתאימים: {preview.totals.matchedItems}</li>
        <li>פעולות מתוכננות: {preview.totals.ops}</li>
        <li>דולגו: {preview.totals.skipped}</li>
      </ul>
      {Object.keys(preview.perRule).length > 0 && (
        <ul className="list-disc ps-5 text-body-sm">
          {Object.entries(preview.perRule).map(([id, c]) => <li key={id}><Ltr className="font-mono">{id}</Ltr>: {c.matched} מתאימים, {c.planned} פעולות, {c.skipped} דולגו</li>)}
        </ul>
      )}
      {byReason.size > 0 && (
        <div>
          <p className="text-label-lg text-on-surface">סיבות לדילוג</p>
          <ul className="list-disc ps-5 text-body-sm">{[...byReason].map(([he, n]) => <li key={he}>{he}: {n}</li>)}</ul>
        </div>
      )}
      <details className="text-body-sm">
        <summary className="cursor-pointer rounded">פירוט הפעולות לפי פריט{preview.truncated ? ' (מוצגים 200 הראשונים)' : ''}</summary>
        <ul className="mt-2 flex flex-col gap-1">
          {preview.items.filter((i) => i.planned.length).map((i) => (
            <li key={i.itemKey}><Ltr className="font-mono">{i.itemKey}</Ltr>: {i.planned.map((p) => `${p.ruleId} ${p.action}${p.value !== undefined ? ` = ${Array.isArray(p.value) ? p.value.join(',') : String(p.value)}` : ''}`).join(' · ')}</li>
          ))}
        </ul>
      </details>
      <p className="text-label-md text-on-surface-variant">חתימת התצוגה: <Ltr className="font-mono">{preview.digest}</Ltr></p>
    </div>
  )
}

function RuleCard({ rule, queues, globalDryRun, busy, onEdit, onToggle, onPreview, onDelete }) {
  const status = ruleStatus(rule, globalDryRun)
  const can = rule.canManage?.ok
  return (
    <li className="flex flex-col gap-3 rounded-(--radius-control) bg-surface-container-low p-4" aria-label={`כלל ${rule.name}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-title-md text-on-surface">{rule.name}</h3>
        <Ltr className="font-mono text-label-md text-on-surface-variant">{rule.id}</Ltr>
        <Badge tone={STATUS_TONE[status.id]} icon={status.id === 'off' ? 'pause_circle' : status.id === 'live' ? 'play_circle' : 'info'}>{status.label}</Badge>
        <span className="text-label-md text-on-surface-variant">סדר {rule.priority}</span>
      </div>
      <p className="text-body-sm text-on-surface-variant">{rule.description}</p>
      <p className="text-label-md text-on-surface-variant">{status.detail}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><p className="text-label-lg text-on-surface">תנאים</p><ul className="list-disc ps-5 text-body-sm">{describeConditions(rule).map((t) => <li key={t}>{t}</li>)}</ul></div>
        <div><p className="text-label-lg text-on-surface">פעולות</p><ul className="list-disc ps-5 text-body-sm">{rule.actions.map((a, i) => <li key={i}>{describeAction(a, queues)}</li>)}</ul></div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="tonal" size="sm" disabled={busy} onClick={() => onPreview(rule)}>תצוגה מקדימה</Button>
        {can ? (
          <>
            <Button variant="outlined" size="sm" disabled={busy} onClick={() => onEdit(rule)}>עריכה</Button>
            <Button variant="outlined" size="sm" disabled={busy} onClick={() => onToggle(rule)}>{rule.enabled ? 'כיבוי' : 'הפעלה (תוכנית בלבד)'}</Button>
            <Button variant="text" size="sm" disabled={busy} onClick={() => onDelete(rule)}>מחיקה</Button>
          </>
        ) : (
          <span className="text-body-sm text-on-surface-variant">צפייה בלבד: {rule.canManage?.he || 'אין הרשאה לנהל את הכלל'}</span>
        )}
      </div>
    </li>
  )
}

/**
 * מסך כללי ההקצאה האוטומטית (§33), למתחזקים. הכול דרך POST /api/developers/automation/rules; השרת הוא שער ההרשאה
 * (תפקיד, חשבון מקושר, הרשאה במאגרי הכלל), והממשק רק מציג מה מותר (canManage) ומונע טעויות.
 *  - כלל חדש נוצר כבוי ו-dry-run. הפעלה אינה מבטלת dry-run, והביצוע עצמו כפוף גם לשערי חבילת הפעולות ולכיבוי החירום.
 *  - תצוגה מקדימה (dry-run) לכלל בודד או לכל המופעלים, ויומן פעולות.
 *  - החלה על מלאי קיים: שני צעדים נפרדים (אישור התצוגה המדויקת, ואז החלה), ולכל אחד תיבת אישור נפרדת (confirmInventory).
 * אחראי ניתוב (route:<תור>) מוצג בנפרד מהמפתח המבצע (assignee).
 */
export default function RulesScreen() {
  const [data, setData] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [audit, setAudit] = useState(null)
  const [editing, setEditing] = useState(null)
  const [formErrors, setFormErrors] = useState([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const [preview, setPreview] = useState(null)
  const [confirmDelete, setConfirmDelete] = useState(null)
  const [inventory, setInventory] = useState({ preview: null, confirm: false, approved: null })

  const load = useCallback(async () => {
    const r = await post({ op: 'list' })
    if (r.body.ok) { setData(r.body); setLoadError(null) } else setLoadError(r.body.message)
  }, [])
  const loadAudit = useCallback(async () => {
    const r = await post({ op: 'audit' })
    setAudit(r.body.ok ? r.body.entries.map(describeAudit) : false)
  }, [])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- טעינה ראשונית מה-API (POST) אחרי ה-mount; אין מקור נתונים אחר
  useEffect(() => { load(); loadAudit() }, [load, loadAudit])

  const run = async (body, { onOk, okText } = {}) => {
    setBusy(true); setMessage(null)
    const r = await post(body)
    setBusy(false)
    if (r.body.ok) {
      if (okText) setMessage({ tone: 'info', text: okText })
      await onOk?.(r.body)
      return r
    }
    setMessage({ tone: r.status === 409 ? 'warning' : 'error', text: r.body.message || 'הפעולה נכשלה.', conflict: r.status === 409 })
    if (r.status === 409) load()
    return r
  }

  async function save() {
    setBusy(true); setFormErrors([]); setMessage(null)
    const isNew = editing.version == null
    const r = await post({ op: 'save', rule: draftToRule(editing.draft), expectedVersion: isNew ? null : editing.version })
    setBusy(false)
    if (r.body.ok) {
      setEditing(null)
      setMessage({ tone: 'info', text: isNew ? 'הכלל נוצר כבוי ובמצב תוכנית בלבד.' : 'הכלל נשמר.' })
      load(); loadAudit()
    } else {
      setFormErrors(r.body.errors?.length ? r.body.errors : [r.body.message || 'השמירה נכשלה.'])
      if (r.status === 409) load()
    }
  }

  const toggle = (rule) => run({ op: 'set-enabled', id: rule.id, enabled: !rule.enabled, expectedVersion: rule.version }, {
    okText: rule.enabled ? 'הכלל כובה.' : 'הכלל הופעל במצב תוכנית בלבד: הוא מחשב מה היה קורה ואינו כותב ל-GitHub.', onOk: () => { load(); loadAudit() },
  })
  const showPreview = (rule) => run({ op: 'preview', ruleId: rule.id }, { onOk: (b) => setPreview({ title: `תצוגה מקדימה: ${rule.name}`, ...b }) })
  async function remove() {
    const rule = confirmDelete
    setConfirmDelete(null)
    await run({ op: 'delete', id: rule.id, expectedVersion: rule.version }, { okText: 'הכלל נמחק (נשמר ביומן).', onOk: () => { load(); loadAudit() } })
  }

  const inventoryPreview = () => run({ op: 'preview' }, { onOk: (b) => setInventory({ preview: b, confirm: false, approved: null }) })
  const approve = () => run({ op: 'approve-inventory', digest: inventory.preview.preview.digest, confirmInventory: true }, {
    okText: 'התצוגה אושרה להחלה על מלאי קיים (חד-פעמי, בתוקף שעה).', onOk: (b) => { setInventory((s) => ({ ...s, approved: b.digest, confirm: false })); loadAudit() },
  })
  const apply = () => run({ op: 'apply-inventory', digest: inventory.approved, confirmInventory: true }, {
    onOk: (b) => { setMessage({ tone: b.dryRun ? 'info' : 'warning', text: b.dryRun ? 'מצב תוכנית בלבד: לא בוצע דבר. כך זה ייראה כשהכתיבה תופעל.' : b.message || 'הכללים הוחלו.' }); setInventory({ preview: null, confirm: false, approved: null }); loadAudit() },
  })

  if (loadError) return <Notice tone="error" role="alert" title="לא ניתן לטעון את הכללים">{loadError}</Notice>
  if (!data) return <p role="status" className="text-body-md text-on-surface-variant">טוענים את הכללים…</p>

  const queueEntries = Object.entries(data.queues || {})
  return (
    <div className="flex flex-col gap-6">
      <Notice tone={data.globalDryRun ? 'info' : 'warning'} role={null} title={data.globalDryRun ? 'המערכת במצב תוכנית בלבד' : 'ביצוע כללים מופעל בשרת'}>
        {data.globalDryRun ? 'שום כלל לא כותב ל-GitHub, גם אם הוא מופעל.' : 'כלל מופעל שאינו במצב תוכנית בלבד יכול לכתוב ל-GitHub, בכפוף לחבילת הפעולות ולכיבוי החירום.'}
      </Notice>
      <Notice tone="info" role={null} title="אחראי ניתוב אינו מפתח מבצע">
        הפעולה "שיוך לתור אחריות" מוסיפה את התווית <Ltr className="font-mono">route:&lt;תור&gt;</Ltr> ומגדירה אחראי ניתוב. היא אינה משייכת מפתח; המשימה נשארת פנויה לקיחה.
        "הקצאה למפתח" משייכת מפתח מבצע (assignee) ובודקת שיש לו הרשאה.
        {queueEntries.length > 0
          ? <> תורים מוגדרים: {queueEntries.map(([q, v]) => `${v.he} (route:${q})`).join(', ')}.</>
          : ' טרם הוגדרו תורי ניתוב באתר, ולכן אי אפשר עדיין לבחור תור.'}
      </Notice>

      {message && <Notice tone={message.tone} role={message.tone === 'error' ? 'alert' : 'status'}>{message.text}</Notice>}

      <section className="flex flex-col gap-3" aria-label="כללי ההקצאה">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-title-lg text-on-surface">הכללים ({data.rules.length})</h2>
          {!editing && <Button variant="filled" size="sm" icon="add" disabled={busy} onClick={() => { setEditing({ draft: emptyDraft(), version: null }); setFormErrors([]) }}>כלל חדש</Button>}
        </div>
        {!data.canCreateGlobal && <p className="text-body-sm text-on-surface-variant">הרשאתך מאפשרת לנהל כללים שמוגבלים למאגרים שבהם יש לך הרשאת maintain. כלל לכל הארגון דורש מנהל כללי.</p>}
        {editing && (
          <RuleForm draft={editing.draft} setDraft={(d) => setEditing({ ...editing, draft: d })} queues={data.queues || {}} isNew={editing.version == null} busy={busy} errors={formErrors}
            onSubmit={save} onCancel={() => { setEditing(null); setFormErrors([]) }} />
        )}
        {data.rules.length === 0 ? (
          <EmptyState icon="rule" title="אין כללים" description="לא הוגדרו כללי הקצאה. כלל חדש נוצר כבוי, ובמצב תוכנית בלבד." tone="plain" />
        ) : (
          <ul className="flex flex-col gap-3">
            {data.rules.map((rule) => (
              <RuleCard key={rule.id} rule={rule} queues={data.queues || {}} globalDryRun={data.globalDryRun} busy={busy}
                onEdit={(r) => { setEditing({ draft: ruleToDraft(r), version: r.version }); setFormErrors([]) }} onToggle={toggle} onPreview={showPreview} onDelete={setConfirmDelete} />
            ))}
          </ul>
        )}
        {preview && (
          <div className="rounded-(--radius-control) bg-surface-container p-4">
            <PreviewView preview={preview.preview} title={preview.title} />
            <div className="mt-3"><Button variant="text" size="sm" onClick={() => setPreview(null)}>סגירת התצוגה</Button></div>
          </div>
        )}
      </section>

      <section className="flex flex-col gap-3" aria-label="החלה על מלאי קיים">
        <h2 className="text-title-lg text-on-surface">החלה על מלאי קיים</h2>
        <p className="text-body-sm text-on-surface-variant">
          כללים פועלים כרגיל רק על פריטים חדשים. החלה על פריטים שכבר קיימים היא פעולה נפרדת בשני צעדים: קודם מאשרים את התצוגה המקדימה המדויקת, ואז מחילים. כל צעד דורש תיבת אישור משלו.
        </p>
        <div><Button variant="tonal" size="sm" disabled={busy} onClick={inventoryPreview}>תצוגה מקדימה לכל הכללים המופעלים</Button></div>
        {inventory.preview && (
          <div className="flex flex-col gap-3 rounded-(--radius-control) bg-surface-container p-4">
            <PreviewView preview={inventory.preview.preview} title={`תצוגה מקדימה לכללים מופעלים (${inventory.preview.ruleIds.length})`} />
            {!inventory.approved ? (
              <>
                <CheckRow checked={inventory.confirm} disabled={busy} onChange={(confirm) => setInventory((s) => ({ ...s, confirm }))}>
                  אני מאשר/ת החלה על פריטים קיימים לפי התצוגה המקדימה הזו בדיוק
                </CheckRow>
                <div><Button variant="filled" size="sm" loading={busy} disabled={busy || !inventory.confirm || inventory.preview.preview.totals.ops === 0} onClick={approve}>אישור התצוגה</Button></div>
              </>
            ) : (
              <>
                <Notice tone="info" role={null}>התצוגה אושרה. ההחלה בפועל כפופה למצב תוכנית בלבד ({data.globalDryRun ? 'פועל כעת' : 'כבוי'}) ולכיבוי החירום.</Notice>
                <CheckRow checked={inventory.confirm} disabled={busy} onChange={(confirm) => setInventory((s) => ({ ...s, confirm }))}>אני מאשר/ת להחיל את הכללים על המלאי הקיים</CheckRow>
                <div><Button variant="filled" size="sm" loading={busy} disabled={busy || !inventory.confirm} onClick={apply}>החלה על המלאי</Button></div>
              </>
            )}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-2" aria-label="יומן פעולות">
        <h2 className="text-title-lg text-on-surface">יומן פעולות</h2>
        {audit === null && <p role="status" className="text-body-sm text-on-surface-variant">טוענים…</p>}
        {audit === false && <Notice tone="warning" role={null}>לא ניתן לטעון את היומן.</Notice>}
        {audit && audit.length === 0 && <p className="text-body-sm text-on-surface-variant">היומן ריק.</p>}
        {audit && audit.length > 0 && (
          <ul className="flex flex-col gap-1 text-body-sm">{audit.map((e, i) => <li key={i}><Ltr className="font-mono text-label-md">{e.at ? new Date(e.at).toLocaleString('he-IL') : ''}</Ltr> · {e.actor} · {e.text}</li>)}</ul>
        )}
      </section>

      {confirmDelete && (
        <ConfirmDialog tone="danger" title={`למחוק את הכלל "${confirmDelete.name}"?`} body="הכלל יכובה ויוסתר מהרשימה; רישום המחיקה נשמר ביומן."
          confirmLabel="מחיקה" onConfirm={remove} onCancel={() => setConfirmDelete(null)} />
      )}
    </div>
  )
}
