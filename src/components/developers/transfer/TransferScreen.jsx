'use client'

import { useEffect, useId, useRef, useState } from 'react'
import Button from '@/components/ui/Button'
import { FIELD_HINT, FIELD_LABEL, fieldClasses } from '@/components/ui/fieldStyles'
import Notice from '@/components/ui/Notice'
import SegmentedControl from '@/components/ui/SegmentedControl'
import ClonePanel from './ClonePanel'
import TransferPreviewPanel from './TransferPreviewPanel'
import TransferVerificationReport from './TransferVerificationReport'

export const TRANSFER_ENDPOINT = '/api/developers/transfer'
export const ACTIONS_ENDPOINT = '/api/developers/actions'
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/

async function post(url, body) {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(body) })
    let json = null
    try { json = await res.json() } catch { json = null }
    return { status: res.status, body: json || { ok: false, message: 'תשובה לא תקינה מהשרת.' } }
  } catch {
    return { status: 0, body: { ok: false, message: 'אין חיבור לשרת. בדקו את החיבור ונסו שוב.' } }
  }
}

function Field({ label, hint, dir, value, onChange, type = 'text', ...rest }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className={FIELD_LABEL}>{label}</label>
      <input id={id} type={type} dir={dir} value={value} onChange={(e) => onChange(e.target.value)} className={fieldClasses()} {...rest} />
      {hint && <p className={FIELD_HINT}>{hint}</p>}
    </div>
  )
}

const keyOf = () => `t${globalThis.crypto?.randomUUID?.().replaceAll('-', '') ?? String(Date.now())}`

/**
 * מסך ההעברה, השכפול והאימות (/library/developers/transfer). הכול דרך POST /api/developers/transfer (תצוגה מקדימה ואימות — בלי כתיבה),
 * וההעברה עצמה דרך approve-transfer ב-/api/developers/actions (עם השער הקשיח, והשרת קובע dry-run). שום פעולה לא רצה בטעינה.
 * @param {{ cloneEnabled?: boolean, dryRun?: boolean, actionsEnabled?: boolean }} props
 */
export default function TransferScreen({ cloneEnabled = false, dryRun = true, actionsEnabled = false }) {
  const [tool, setTool] = useState('transfer')
  const [repo, setRepo] = useState('')
  const [number, setNumber] = useState('')
  const [targetRepo, setTargetRepo] = useState('')
  const [snapshotKeyInput, setSnapshotKeyInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const messageRef = useRef(null)
  const [preview, setPreview] = useState(null)
  const [verification, setVerification] = useState(null)
  const [clone, setClone] = useState(null)
  const [cloneResult, setCloneResult] = useState(null)

  // התצוגה המקדימה ארוכה והכפתור בתחתיתה, וההודעה מעל הטופס: בלי גלילה המשתמש רואה כאילו לא קרה כלום
  useEffect(() => { if (message) messageRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }) }, [message])

  const changeContext = (setter) => (value) => {
    setter(value)
    setPreview(null)
    setClone(null)
    setVerification(null)
    setCloneResult(null)
    setMessage(null)
  }

  const n = Number(number)
  const valid = REPO_RE.test(repo) && Number.isInteger(n) && n > 0 && REPO_RE.test(targetRepo)
  const fail = (res) => setMessage({ tone: res.status === 0 || res.status >= 500 ? 'error' : 'warning', text: res.body.message || 'הפעולה נכשלה.' })
  const run = async (fn) => { setBusy(true); setMessage(null); try { await fn() } finally { setBusy(false) } }

  const doPreview = () => run(async () => {
    setVerification(null)
    const res = await post(TRANSFER_ENDPOINT, { op: 'transfer-preview', repo, number: n, targetRepo })
    if (!res.body.ok) { setPreview(null); return fail(res) }
    setPreview({ preview: res.body.preview, snapshotKey: res.body.snapshotKey })
    setSnapshotKeyInput(res.body.snapshotKey)
  })

  const doConfirm = () => run(async () => {
    const res = await post(ACTIONS_ENDPOINT, { action: 'approve-transfer', repo, number: n, targetRepo, expected: repo, idempotencyKey: keyOf() })
    if (res.body.ok) setMessage({ tone: 'info', text: res.body.result === 'dry-run' ? 'תוכנית בלבד: לא נשלח דבר ל-GitHub (dry-run).' : res.body.message || 'בוצע.' })
    else fail(res)
  })

  const doVerify = () => run(async () => {
    const res = await post(TRANSFER_ENDPOINT, { op: 'transfer-verify', repo, number: n, snapshotKey: snapshotKeyInput.trim() })
    if (!res.body.ok) { setVerification(null); return fail(res) }
    setVerification(res.body.verification)
  })

  const doClonePreview = (edits) => run(async () => {
    setCloneResult(null)
    const res = await post(TRANSFER_ENDPOINT, { op: 'clone-preview', repo, number: n, targetRepo, ...(edits ? { edits } : {}) })
    if (!res.body.ok) { setClone(null); return fail(res) }
    setClone({ plan: res.body.plan, digest: res.body.digest, edits: edits || null, version: (clone?.version ?? 0) + 1 })
  })

  const doClone = ({ digest }) => run(async () => {
    const res = await post(TRANSFER_ENDPOINT, { op: 'clone', repo, number: n, targetRepo, digest, ...(clone?.edits ? { edits: clone.edits } : {}) })
    if (res.body.ok) setCloneResult({ tone: 'info', message: res.body.message || (res.body.result === 'dry-run' ? 'תוכנית בלבד: לא נשלח דבר ל-GitHub (dry-run).' : 'בוצע.') })
    else setCloneResult({ tone: res.status >= 500 || res.status === 0 ? 'error' : 'warning', message: res.body.message || 'הפעולה נכשלה.' })
  })

  const tools = [{ value: 'transfer', label: 'העברה' }, ...(cloneEnabled ? [{ value: 'clone', label: 'שכפול' }] : [])]

  return (
    <div className="flex flex-col gap-5">
      <p className="text-body-md text-on-surface-variant">
        תצוגה מקדימה לפני כל העברה או שכפול: מה נשמר, מה אובד, ומה חוסם. {dryRun ? 'כרגע הכול במצב תוכנית בלבד (dry-run): שום דבר לא נכתב ל-GitHub.' : 'הכתיבה האמיתית מותרת רק במאגרי בדיקה שיועדו במפורש.'}
      </p>
      {tools.length > 1 && <SegmentedControl label="כלי" options={tools} value={tool} onChange={(t) => { setTool(t); setMessage(null) }} />}

      <form className="grid gap-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); if (!valid || busy) return; if (tool === 'clone') doClonePreview(); else doPreview() }}>
        <Field label="מאגר המקור" dir="ltr" value={repo} onChange={changeContext(setRepo)} disabled={busy} placeholder="otzaria" autoComplete="off" />
        <Field label="מספר ה-issue" dir="ltr" type="number" min="1" value={number} onChange={changeContext(setNumber)} disabled={busy} placeholder="123" />
        <Field label={tool === 'clone' ? 'מאגר היעד לשכפול' : 'מאגר היעד'} dir="ltr" value={targetRepo} onChange={changeContext(setTargetRepo)} disabled={busy} placeholder="otzaria-library" autoComplete="off" />
        <div className="sm:col-span-3"><Button type="submit" variant="filled" disabled={!valid || busy} loading={busy}>תצוגה מקדימה</Button></div>
      </form>

      {message && <div ref={messageRef}><Notice tone={message.tone} role={message.tone === 'info' ? 'status' : 'alert'}>{message.text}</Notice></div>}

      {tool === 'transfer' && preview && (
        <TransferPreviewPanel preview={preview.preview} snapshotKey={preview.snapshotKey} busy={busy} onConfirm={actionsEnabled ? doConfirm : undefined} />
      )}
      {tool === 'transfer' && preview && !actionsEnabled && <Notice tone="info">ביצוע ההעברה עצמה מוצג רק כשחבילת הפעולות פעילה (DEVELOPER_HUB_ACTIONS_ENABLED). עד אז זו תצוגה מקדימה בלבד.</Notice>}

      {tool === 'transfer' && (
        <section aria-labelledby="transfer-verify-title" className="flex flex-col gap-3">
          <h2 id="transfer-verify-title" className="text-title-md text-on-surface">בדיקת העברה שבוצעה</h2>
          <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
            <Field label="מפתח האימות (מהתצוגה המקדימה)" dir="ltr" value={snapshotKeyInput} onChange={setSnapshotKeyInput} hint="אפשר להריץ אחרי שההעברה בוצעה. השדות למעלה הם המקור שהועבר." />
            <Button variant="tonal" disabled={!REPO_RE.test(repo) || !(n > 0) || !snapshotKeyInput.trim() || busy} onClick={doVerify}>אימות</Button>
          </div>
          {verification && <TransferVerificationReport verification={verification} />}
        </section>
      )}

      {tool === 'clone' && clone && (
        <ClonePanel key={clone.version} plan={clone.plan} digest={clone.digest} busy={busy} result={cloneResult}
          onPreview={(edits) => doClonePreview(edits)} onExecute={doClone} />
      )}
    </div>
  )
}
