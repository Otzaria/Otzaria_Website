'use client'

import { useId, useState } from 'react'
import { FIELD_LABEL, fieldClasses } from '@/components/ui/fieldStyles'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import Drawer from '@/components/ui/Drawer'
import EmptyState from '@/components/ui/EmptyState'
import Ltr from '@/components/ui/Ltr'
import Notice from '@/components/ui/Notice'
import RelativeTime from '@/components/ui/RelativeTime'
import Skeleton from '@/components/ui/Skeleton'
import { CI_LABELS, ITEM_STATE_LABELS, PR_STATE_LABELS, REVIEW_DECISION_LABELS, describeActivity, labelOf } from '@/lib/devhub/hub/labels'
import { priorityLabel } from '@/lib/devhub/projectFields'
import ExternalLink from '@/components/developers/ExternalLink'
import LabelName, { useHebrewLabel } from '@/components/developers/LabelName'
import { useItemDetails } from './useItemDetails'

const REVIEW_STATE_LABELS = { APPROVED: 'אישר', CHANGES_REQUESTED: 'ביקש שינויים', COMMENTED: 'הוסיף הערות', DISMISSED: 'הסקירה בוטלה', PENDING: 'בהמתנה' }
const prState = (p) => (p.merged ? PR_STATE_LABELS.merged : p.draft ? PR_STATE_LABELS.draft : labelOf(ITEM_STATE_LABELS, p.state))

function Section({ title, children }) {
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <h3 className="text-title-sm text-on-surface">{title}</h3>
      {children}
    </section>
  )
}

function RefList({ items, render, empty }) {
  return items?.length ? <ul className="flex flex-col gap-1 text-body-sm">{items.map((i) => <li key={i.key}>{render(i)}</li>)}</ul> : <p className="text-body-sm text-on-surface-variant">{empty}</p>
}

/** טקסט גולמי בלבד (כתוב ע"י אחרים): בלי HTML ובלי המרת קישורים */
function PlainText({ text, truncated }) {
  return (
    <div>
      <p dir="auto" className="whitespace-pre-wrap break-words text-body-md text-on-surface">{text || <span className="text-on-surface-variant">אין תוכן.</span>}</p>
      {truncated && <p className="mt-1 text-label-sm text-on-surface-variant">התוכן קוצר. את המלא אפשר לראות ב-GitHub.</p>}
    </div>
  )
}

const newCommentKey = () => globalThis.crypto?.randomUUID?.() || `comment-${Date.now()}-${Math.random().toString(36).slice(2)}`

function CommentForm({ item, onCommented }) {
  const id = useId()
  const [value, setValue] = useState('')
  const [key, setKey] = useState(newCommentKey)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState('')
  async function send(e) {
    e.preventDefault()
    if (busy || !value.trim() || !item.nodeId) return
    setBusy(true); setResult('')
    try {
      const res = await fetch('/api/developers/actions', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'add-comment', repo: item.repo, number: item.number, kind: item.kind, value, expected: item.nodeId, idempotencyKey: key }) })
      const body = await res.json()
      if (res.ok && body.ok && body.result === 'done') {
        setResult('התגובה פורסמה.'); setKey(newCommentKey()); setValue(''); onCommented()
      } else setResult(body.result === 'dry-run' ? 'מצב תוכנית בלבד: לא פורסמה תגובה.' : body.message || 'הפרסום לא הצליח; בדקו את המצב לפני ניסיון נוסף.')
    } catch { setResult('לא ניתן לאמת את התוצאה. בדקו ב-GitHub לפני ניסיון נוסף.') }
    finally { setBusy(false) }
  }
  return <form className="flex flex-col gap-2" onSubmit={send}>
    <label htmlFor={id} className={FIELD_LABEL}>תגובה חדשה</label>
    <textarea id={id} value={value} maxLength={5000} readOnly={busy} onChange={(e) => { setValue(e.target.value); setKey(newCommentKey()); setResult('') }} className={fieldClasses({ kind: 'textarea' })} />
    <p className="text-label-sm text-on-surface-variant">התגובה תפורסם ב-GitHub בשם מרכז העבודה ובציון החשבון המקושר שלך.</p>
    <div><Button type="submit" size="sm" variant="filled" disabled={busy || !value.trim() || !item.nodeId}>{busy ? 'מפרסם…' : 'פרסום תגובה'}</Button></div>
    <p role="status" className="text-body-sm">{result}</p>
  </form>
}
function ReporterContactForm({ item, nodeId, onSent }) {
  const id = useId()
  const [reports, setReports] = useState(null)
  const [reportId, setReportId] = useState('')
  const [subject, setSubject] = useState('')
  const [message, setMessage] = useState('')
  const [key, setKey] = useState(newCommentKey)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState('')
  const target = { repo: item.repo, number: item.number, nodeId }
  async function discover() {
    setBusy(true); setResult('')
    try {
      const res = await fetch('/api/developers/hub/contact?' + new URLSearchParams(target), { credentials: 'same-origin', cache: 'no-store' })
      const body = await res.json()
      if (!res.ok || !body.ok) { setResult(body.message || 'לא ניתן לבדוק דיווחים.'); return }
      setReports(body.reports); setReportId(body.reports[0]?.reportId || '')
      if (!body.reports.length) setResult('אין דיווח מקושר שניתן לפנות למדווח שלו.')
    } catch { setResult('לא ניתן לבדוק דיווחים.') }
    finally { setBusy(false) }
  }
  const edit = (setter) => (e) => { setter(e.target.value); setKey(newCommentKey()); setResult('') }
  async function send(e) {
    e.preventDefault()
    if (busy || !reportId || !subject.trim() || !message.trim()) return
    setBusy(true); setResult('')
    try {
      const res = await fetch('/api/developers/hub/contact', { method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...target, reportId, subject, message, idempotencyKey: key }) })
      const body = await res.json()
      if (res.ok && body.result === 'done') { setResult('המייל נשלח.'); setSubject(''); setMessage(''); setKey(newCommentKey()); onSent() }
      else setResult(body.message || 'לא ניתן לאמת את השליחה; בדקו ביומן הדיווח.')
    } catch { setResult('לא ניתן לאמת את השליחה; בדקו ביומן הדיווח.') }
    finally { setBusy(false) }
  }
  return <form className="flex flex-col gap-2" onSubmit={send}>
    {reports === null && <div><Button type="button" size="sm" variant="tonal" onClick={discover} disabled={busy || !nodeId}>בדיקת דיווח מקושר לשליחת מייל</Button></div>}
    {reports?.length > 0 && <>
      <label htmlFor={id + '-report'} className={FIELD_LABEL}>דיווח</label>
      <select id={id + '-report'} value={reportId} disabled={busy} onChange={edit(setReportId)} className={fieldClasses({ kind: 'select' })}>
        {reports.map((r) => <option key={r.reportId} value={r.reportId}>{r.reportId}</option>)}
      </select>
      <label htmlFor={id + '-subject'} className={FIELD_LABEL}>נושא המייל</label>
      <input id={id + '-subject'} value={subject} maxLength={200} readOnly={busy} onChange={edit(setSubject)} className={fieldClasses({})} />
      <label htmlFor={id + '-message'} className={FIELD_LABEL}>הודעה למדווח</label>
      <textarea id={id + '-message'} value={message} maxLength={5000} readOnly={busy} onChange={edit(setMessage)} className={fieldClasses({ kind: 'textarea' })} />
      <p className="text-label-sm text-on-surface-variant">השליחה מתועדת בדיווח ועשויה להופיע גם בתגובות ב-GitHub. אין לכלול פרטים אישיים.</p>
      <div><Button type="submit" size="sm" variant="filled" disabled={busy || !subject.trim() || !message.trim()}>{busy ? 'שולח…' : 'שליחת מייל למדווח'}</Button></div>
    </>}
    <p role="status" className="text-body-sm">{result}</p>
  </form>
}
function Body({ item, state, details, retry, manage, commentEnabled }) {
  const heLabel = useHebrewLabel()
  const activityText = (a) => describeActivity(a.detail?.label ? { ...a, detail: { ...a.detail, label: heLabel(a.detail.label) ?? a.detail.label } } : a)
  if (state === 'loading' || state === 'idle') return <div role="status" aria-label="טוען פרטים" className="flex flex-col gap-3"><Skeleton className="h-6 w-2/3" /><Skeleton className="h-24 w-full" /><Skeleton className="h-16 w-full" /></div>
  if (state === 'notfound') return <EmptyState tone="plain" icon="search_off" title="הפריט לא נמצא" description="ייתכן שהוא נמחק, הועבר, או שאין לכם הרשאה לראות אותו." />
  if (state === 'error') return <Notice tone="error" role="alert" action={<Button size="sm" variant="tonal" onClick={retry}>ניסיון חוזר</Button>}>טעינת הפרטים נכשלה.</Notice>
  const isPr = details.kind === 'pr'
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap gap-2">
        <Badge tone={details.state === 'open' ? 'success' : 'neutral'}>{isPr && details.merged ? PR_STATE_LABELS.merged : labelOf(ITEM_STATE_LABELS, details.state)}</Badge>
        {item.priority && <Badge tone="warning">עדיפות: {priorityLabel(item.priority)}</Badge>}
        {item.status && <Badge tone="info">{item.status}</Badge>}
        {item.milestone && <Badge>גרסת יעד: <Ltr>{item.milestone.title}</Ltr></Badge>}
        {isPr && item.reviewDecision && <Badge>{labelOf(REVIEW_DECISION_LABELS, item.reviewDecision)}</Badge>}
        {isPr && <Badge>בדיקות: {labelOf(CI_LABELS, item.ci)}</Badge>}
      </div>
      <p className="text-body-sm text-on-surface-variant">
        {details.author && <>נפתח ע״י <Ltr>{details.author}</Ltr> · </>}
        <RelativeTime date={details.createdAt} prefix="נפתח" /> · <RelativeTime date={details.updatedAt} prefix="עודכן" />
      </p>
      {item.labels?.length > 0 && <ul className="flex flex-wrap gap-1.5" aria-label="תוויות">{item.labels.map((l) => <li key={l}><Badge size="sm"><LabelName name={l} /></Badge></li>)}</ul>}
      {item.assignees?.length > 0 && <p className="text-body-sm">מטפלים: {item.assignees.map((a) => <span key={a} className="me-2"><Ltr>{a}</Ltr></span>)}</p>}
      {manage && <Section title="פעולות ניהול">{manage}</Section>}
      <Section title="תוכן"><PlainText text={details.body} truncated={details.bodyTruncated} /></Section>
      {isPr ? (
        <>
          <Section title="איסויים שה-PR סוגר"><RefList items={details.closingIssues} empty="אין איסויים מקושרים." render={(i) => <><Ltr>{i.key}</Ltr> {i.title} <span className="text-on-surface-variant">({labelOf(ITEM_STATE_LABELS, i.state)})</span></>} /></Section>
          <Section title="סקירות">{details.reviews.length ? <ul className="text-body-sm">{details.reviews.map((r) => <li key={r.author}><Ltr>{r.author}</Ltr>: {labelOf(REVIEW_STATE_LABELS, r.state)}</li>)}</ul> : <p className="text-body-sm text-on-surface-variant">עדיין אין סקירות.</p>}</Section>
        </>
      ) : (
        <>
          <Section title={`משימות משנה${details.subIssuesTotal ? ` (${details.subIssuesTotal})` : ''}`}><RefList items={details.subIssues} empty="אין משימות משנה." render={(i) => <><Ltr>{i.key}</Ltr> {i.title} <span className="text-on-surface-variant">({labelOf(ITEM_STATE_LABELS, i.state)})</span></>} /></Section>
          <Section title="תלויות (נחסם ע״י)"><RefList items={details.blockedBy} empty="אין תלויות." render={(i) => <><Ltr>{i.key}</Ltr> {i.title} <span className="text-on-surface-variant">({labelOf(ITEM_STATE_LABELS, i.state)})</span></>} /></Section>
          <Section title="PRs מקושרים"><RefList items={details.linkedPrs} empty="אין PR מקושרים." render={(p) => <><Ltr>{p.key}</Ltr> {p.title} <span className="text-on-surface-variant">({prState(p)})</span></>} /></Section>
        </>
      )}
      <Section title={`תגובות (${details.commentsTotal})`}>
        {details.comments.length ? (
          <ul className="flex flex-col gap-3">
            {details.comments.map((c) => (
              <li key={c.id} className="rounded-(--radius-control) bg-surface-container p-3">
                <p className="mb-1 text-label-md text-on-surface-variant">{c.author ? <Ltr>{c.author}</Ltr> : 'משתמש שנמחק'} · <RelativeTime date={c.createdAt} /></p>
                <PlainText text={c.body} truncated={c.truncated} />
              </li>
            ))}
          </ul>
        ) : <p className="text-body-sm text-on-surface-variant">אין תגובות.</p>}
        {commentEnabled && <CommentForm item={{ ...item, nodeId: details.nodeId || item.nodeId }} onCommented={retry} />}
        {commentEnabled && !isPr && <ReporterContactForm item={item} nodeId={details.nodeId || item.nodeId} onSent={retry} />}
        {details.commentsTotal > details.comments.length && <p className="text-label-sm text-on-surface-variant">מוצגות {details.comments.length} התגובות הראשונות. את כולן אפשר לראות ב-GitHub.</p>}
      </Section>
      <Section title="היסטוריית פעילות">
        {details.activity.length ? (
          <ul className="flex flex-col gap-1 text-body-sm">
            {details.activity.map((a, i) => <li key={`${a.at}-${i}`}>{a.actor ? <Ltr>{a.actor}</Ltr> : 'מערכת'} {activityText(a)} · <RelativeTime date={a.at} /></li>)}
          </ul>
        ) : <p className="text-body-sm text-on-surface-variant">אין פעילות להצגה.</p>}
      </Section>
      {details.reportLink && <Section title="דיווח מקורי"><p className="text-body-sm">יש דיווח מקורי מקושר.</p></Section>}
    </div>
  )
}

/**
 * חלונית הפרטים של פריט (§27): נפתחת מעל הרשימה בלי ניווט. התוכן נטען רק עכשיו (useItemDetails), פריט אחד בכל פעם.
 * manage — לוח הניהול הישיר (InlineActionPanel), מוצג מעל התוכן; reloadToken — עולה אחרי שינוי מוצלח וגורם לטעינה מחדש של הפרטים.
 * ל-PR: קישורים ישירים ל-Diff ולבדיקות ב-GitHub (מיזוג וסקירה נשארים שם).
 * @param {{ item: object, onClose: () => void, returnFocus?: any, manage?: import('react').ReactNode, reloadToken?: number }} props
 */
export default function ItemDrawer({ item, onClose, returnFocus, manage = null, reloadToken = 0, commentEnabled = false }) {
  const { status, details, retry } = useItemDetails(item, reloadToken)
  return (
    <Drawer title={item.title} subtitle={<span>{item.repoHe} <Ltr>#{item.number}</Ltr></span>} onClose={onClose} returnFocus={returnFocus}
      footer={(
        <span className="flex flex-wrap gap-x-4 gap-y-1">
          <ExternalLink href={item.url}>פתיחה ב-GitHub</ExternalLink>
          {item.kind === 'pr' && <ExternalLink href={`${item.url}/files`}>Diff ב-GitHub</ExternalLink>}
          {item.kind === 'pr' && <ExternalLink href={`${item.url}/checks`}>צפייה בבדיקות</ExternalLink>}
        </span>
      )}>
      <Body item={item} state={status} details={details} retry={retry} manage={manage} commentEnabled={commentEnabled} />
    </Drawer>
  )
}
