'use client'

import { useId, useRef, useState } from 'react'
import AppIcon from '@/components/ui/AppIcon'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import ConfirmDialog from '@/components/ui/ConfirmDialog'
import ExpandToggle from '@/components/ui/ExpandToggle'
import Ltr from '@/components/ui/Ltr'
import NewWindowHint from '@/components/ui/NewWindowHint'
import Notice from '@/components/ui/Notice'
import RelativeTime from '@/components/ui/RelativeTime'
import { cx } from '@/components/ui/cx'
import { ageText, calendarDay } from '@/lib/adminTerms'
import { ACTION_STATUS_LABELS, actionLabel } from '@/lib/ai/prompts'
import DiffViewer from './DiffViewer'

const COMMIT = 'github_commit_changes'
const PR = 'github_create_pull_request'

const ACTION_ICONS = { [COMMIT]: 'edit_document', [PR]: 'merge' }

/** מצב פעולה שהוכרעה: אייקון, גוון וטקסט (approved = אושר ועדיין רץ) */
const DECIDED_STATUS = {
  done: { icon: 'check_circle', tone: 'success', iconClass: 'text-success', label: ACTION_STATUS_LABELS.done },
  failed: { icon: 'error', tone: 'error', iconClass: 'text-error', label: ACTION_STATUS_LABELS.failed },
  rejected: { icon: 'block', tone: 'neutral', iconClass: 'text-on-surface-variant', label: ACTION_STATUS_LABELS.rejected },
  approved: { icon: 'hourglass_top', tone: 'info', iconClass: 'text-on-surface-variant motion-safe:animate-pulse', label: 'מבצע…' },
}

/** גוף PR ארוך מזה (תווים / שורות) — מקוצר עם כפתור הרחבה */
const LONG_BODY_CHARS = 600
const LONG_BODY_LINES = 10

const NOTE = 'כל משתמש מורשה יכול לאשר או לדחות. שליחת הודעה חדשה תדחה את הפעולה אוטומטית.'

const TIME_FORMAT = new Intl.DateTimeFormat('he-IL', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jerusalem' })

/** "היום, 14:05" / "אתמול, 09:30" / "לפני 3 ימים" — מתי הוכרעה הפעולה. תאריך לא תקין — "" */
export function decidedTimeText(date, now = Date.now()) {
  const text = ageText(date, now)
  if (!text) return ''
  const ms = new Date(date).getTime()
  return calendarDay(now) - calendarDay(ms) <= 1 ? `${text}, ${TIME_FORMAT.format(ms)}` : text
}

/** האם האישור דורש שלב אישור נוסף: קומיט ישיר לענף הראשי, או מאגר פרטי */
export function approvalRisk(action) {
  const p = action?.preview || {}
  return {
    defaultBranch: action?.name === COMMIT && Boolean(p.isDefaultBranch),
    privateRepo: Boolean(p.repoPrivate),
  }
}

/**
 * כרטיס אישור לפעולת כתיבה בגיטהאב שה-AI ביקש (actions[] בהודעת assistant — docs/ai-chat/API.md).
 * pending — כרטיס בולט עם התצוגה המקדימה (מאגר, ענף, הודעה / כותרת, קבצים ו-diff) וכפתורי "אישור וביצוע" /
 * "דחייה"; קומיט לענף הראשי או מאגר פרטי — אישור נוסף בחלון (ConfirmDialog) לפני onDecide('approve').
 * הוכרעה — שורה מקוצרת: מצב, מי ומתי, קישור לתוצאה, שגיאה, ו"פרטי הפעולה" מתקפל.
 * busy — ההכרעה נשלחת (שני הכפתורים מושבתים בלי לאבד פוקוס); disabled + disabledReason — אי אפשר להכריע.
 * לחיצה כפולה נבלעת גם לפני שההורה מעדכן busy (כל עוד ההבטחה ש-onDecide החזיר לא הסתיימה).
 *
 * @param {{ action: { toolUseId: string, name: string, status: 'pending'|'approved'|'rejected'|'done'|'failed',
 *   preview?: object, result?: object | null, decidedByName?: string | null, decidedAt?: string | null },
 *   onDecide?: (decision: 'approve'|'reject') => void | Promise<unknown>, busy?: boolean, disabled?: boolean,
 *   disabledReason?: string, className?: string }} props
 */
export default function ApprovalCard({ action, onDecide, busy = false, disabled = false, disabledReason, className }) {
  if (!action) return null
  if (action.status === 'pending') {
    return <PendingCard action={action} onDecide={onDecide} busy={busy} disabled={disabled} disabledReason={disabledReason} className={className} />
  }
  return <DecidedCard action={action} className={className} />
}

function CardTitle({ id, name, className }) {
  return (
    <h3 id={id} className={cx('flex min-w-0 items-center gap-2', className)}>
      <AppIcon name={ACTION_ICONS[name] || 'smart_toy'} className="shrink-0 text-icon-md text-primary" />
      <span className="min-w-0">{actionLabel(name)}</span>
    </h3>
  )
}

function PendingCard({ action, onDecide, busy, disabled, disabledReason, className }) {
  const titleId = useId()
  const reasonId = useId()
  const pendingRef = useRef(false)
  const [sending, setSending] = useState(false)
  const [clicked, setClicked] = useState(/** @type {'approve'|'reject'|null} */ (null))
  const [confirming, setConfirming] = useState(false)
  const risk = approvalRisk(action)
  const p = action.preview || {}
  const blocked = disabled || busy || sending

  const decide = async (decision) => {
    if (pendingRef.current || busy || disabled) return
    pendingRef.current = true
    setClicked(decision)
    setSending(true)
    try {
      await onDecide?.(decision)
    } catch {
      // השגיאה מוצגת אצל ההורה; כאן רק משחררים את הכפתורים
    } finally {
      pendingRef.current = false
      setSending(false)
    }
  }

  const onApprove = () => {
    if (pendingRef.current || busy || disabled) return
    if (risk.defaultBranch || risk.privateRepo) setConfirming(true)
    else decide('approve')
  }

  const showReason = disabled && Boolean(disabledReason)
  const loadingOf = (d) => clicked === d && (sending || busy)

  return (
    <section
      aria-labelledby={titleId}
      className={cx('flex flex-col gap-4 rounded-card border border-outline-variant bg-surface-container-low p-4', className)}
    >
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <CardTitle id={titleId} name={action.name} className="text-title-md text-on-surface" />
        <Badge tone="warning" icon="pending">{ACTION_STATUS_LABELS.pending}</Badge>
      </header>

      <ActionPreview action={action} />

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="filled"
            icon="check"
            onClick={onApprove}
            disabled={disabled}
            softDisabled={!disabled && (busy || sending)}
            loading={loadingOf('approve')}
            aria-describedby={showReason ? reasonId : undefined}
          >
            אישור וביצוע
          </Button>
          <Button
            variant="outlined"
            icon="close"
            onClick={() => decide('reject')}
            disabled={disabled}
            softDisabled={!disabled && (busy || sending)}
            loading={loadingOf('reject')}
            aria-describedby={showReason ? reasonId : undefined}
          >
            דחייה
          </Button>
        </div>
        {showReason && (
          <p id={reasonId} className="flex items-start gap-1.5 text-body-sm text-on-surface-variant">
            <AppIcon name="info" className="mt-0.5 shrink-0 text-icon-sm" />
            <span dir="auto">{disabledReason}</span>
          </p>
        )}
        <p className="text-body-sm text-on-surface-variant">{NOTE}</p>
      </div>

      {confirming && (
        <ConfirmDialog
          title={risk.defaultBranch ? 'לבצע קומיט ישיר לענף הראשי?' : 'לבצע את הפעולה במאגר פרטי?'}
          body={<ConfirmBody risk={risk} preview={p} />}
          confirmLabel="אישור וביצוע"
          tone={risk.defaultBranch ? 'danger' : 'default'}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false)
            if (!blocked) decide('approve')
          }}
        />
      )}
    </section>
  )
}

function ConfirmBody({ risk, preview }) {
  return (
    <div className="flex flex-col gap-2">
      {risk.defaultBranch && (
        <p>
          השינויים ייכנסו מיד לענף <Ltr className="font-code">{preview.branch}</Ltr> במאגר{' '}
          <Ltr className="font-code">{preview.repo}</Ltr>, בלי ענף נפרד ובלי Pull Request לבדיקה.
        </p>
      )}
      {risk.privateRepo && (
        <p>
          <Ltr className="font-code">{preview.repo}</Ltr> הוא מאגר פרטי. כדאי לוודא שהשינוי מתאים לו ושאין בו מידע שאסור
          לכתוב שם.
        </p>
      )}
    </div>
  )
}

function DecidedCard({ action, className }) {
  const titleId = useId()
  const detailsId = useId()
  const [showDetails, setShowDetails] = useState(false)
  const s = DECIDED_STATUS[action.status] || { icon: 'info', tone: 'neutral', iconClass: 'text-on-surface-variant', label: ACTION_STATUS_LABELS[action.status] || String(action.status || '') }
  const r = action.result || {}
  const isPr = action.name === PR
  const reference = isPr
    ? (r.number ? `#${r.number}` : '')
    : (typeof r.commitSha === 'string' ? r.commitSha.slice(0, 7) : '')
  const when = action.decidedAt ? decidedTimeText(action.decidedAt) : ''

  return (
    <section
      aria-labelledby={titleId}
      className={cx('flex flex-col gap-2 rounded-card border border-outline-variant bg-surface px-4 py-3', className)}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <CardTitle id={titleId} name={action.name} className="text-title-sm text-on-surface" />
        <Badge tone={s.tone}>
          <AppIcon name={s.icon} className={cx('text-[1.15em]', s.iconClass)} />
          {s.label}
        </Badge>
        {reference && action.status === 'done' && <Ltr className="font-code text-body-sm text-on-surface-variant">{reference}</Ltr>}
        {(action.decidedByName || when) && (
          <span className="text-body-sm text-on-surface-variant">
            {action.decidedByName && <>על ידי <bdi>{action.decidedByName}</bdi></>}
            {action.decidedByName && when && ' · '}
            {when && <RelativeTime date={action.decidedAt} format={decidedTimeText} />}
          </span>
        )}
        {r.url && action.status === 'done' && (
          <Button href={r.url} external variant="text" size="sm" iconEnd="open_in_new" className="ms-auto">
            {isPr ? 'צפייה ב-Pull Request' : 'צפייה בקומיט'}
            <NewWindowHint destination="ב-GitHub" />
          </Button>
        )}
      </div>

      {action.status === 'failed' && r.error && (
        <p className="flex items-start gap-1.5 text-body-sm text-error">
          <AppIcon name="error" className="mt-0.5 shrink-0 text-icon-sm" />
          <span dir="auto" className="min-w-0 break-words">{r.error}</span>
        </p>
      )}
      {/* ביצוע שנקטע בקריסת השרת (docs/ai-chat/API.md): לא ידוע אם השינוי נכתב */}
      {action.status === 'failed' && r.interrupted && (
        <p className="text-body-sm text-on-surface-variant">הביצוע נקטע באמצע, ולא ידוע אם השינוי נכתב בגיטהאב. כדאי לבדוק במאגר לפני שמנסים שוב.</p>
      )}
      {action.status === 'rejected' && r.autoRejected && (
        <p className="text-body-sm text-on-surface-variant">נדחתה אוטומטית, כי נשלחה הודעה חדשה לפני ההכרעה.</p>
      )}

      {action.preview && (
        <div className="flex flex-col gap-3">
          <div>
            <ExpandToggle label="פרטי הפעולה" expanded={showDetails} controls={detailsId} onToggle={() => setShowDetails((v) => !v)} />
          </div>
          <div id={detailsId} hidden={!showDetails}>
            {showDetails && <ActionPreview action={action} />}
          </div>
        </div>
      )}
    </section>
  )
}

/** שורת "תווית: ערך" בתצוגה המקדימה */
function Field({ label, children }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <dt className="text-label-md text-on-surface-variant">{label}:</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-2 text-body-md text-on-surface">{children}</dd>
    </div>
  )
}

function RepoValue({ repo, isPrivate }) {
  return (
    <>
      <Ltr className="font-code">{repo}</Ltr>
      {isPrivate && <Badge icon="lock">מאגר פרטי</Badge>}
    </>
  )
}

/**
 * התצוגה המקדימה של פעולה (preview לפי name) — משותפת לכרטיס הממתין ול"פרטי הפעולה" שאחרי ההכרעה.
 * @param {{ action: { name: string, preview?: object } }} props
 */
export function ActionPreview({ action }) {
  const p = action?.preview
  if (!p) return null
  return action.name === PR ? <PrPreview p={p} /> : <CommitPreview p={p} />
}

function CommitPreview({ p }) {
  const files = Array.isArray(p.files) ? p.files : []
  return (
    <div className="flex flex-col gap-3">
      <dl className="flex flex-col gap-1.5">
        <Field label="מאגר"><RepoValue repo={p.repo} isPrivate={p.repoPrivate} /></Field>
        <Field label="ענף"><Ltr className="font-code">{p.branch}</Ltr></Field>
      </dl>
      {p.isDefaultBranch && (
        <Notice tone="warning" role={null} title={<>קומיט ישיר לענף הראשי (<Ltr className="font-code">{p.branch}</Ltr>)</>}>
          השינויים ייכנסו ישירות לענף הראשי של המאגר — בלי ענף נפרד ובלי Pull Request שאפשר לבדוק לפני המיזוג.
        </Notice>
      )}
      {p.newBranch && (
        <p className="flex items-center gap-1.5 text-body-sm text-on-surface-variant">
          <AppIcon name="fork_right" className="shrink-0 text-icon-sm" />
          <span>
            ייווצר ענף חדש <Ltr className="font-code text-on-surface">{p.branch}</Ltr>
            {p.baseBranch && <> מתוך <Ltr className="font-code text-on-surface">{p.baseBranch}</Ltr></>}
          </span>
        </p>
      )}
      {p.message && (
        <div className="flex flex-col gap-1">
          <p className="text-label-md text-on-surface-variant">הודעת הקומיט</p>
          <p dir="auto" className="whitespace-pre-wrap break-words rounded-control bg-surface-container px-3 py-2 text-body-sm text-on-surface">
            {p.message}
          </p>
        </div>
      )}
      {files.length > 0 && (
        <div className="flex flex-col gap-1">
          <p className="text-label-md text-on-surface-variant">{filesCountText(files.length)}</p>
          <DiffViewer files={files} />
        </div>
      )}
    </div>
  )
}

function PrPreview({ p }) {
  const files = Array.isArray(p.files) ? p.files : []
  return (
    <div className="flex flex-col gap-3">
      <dl className="flex flex-col gap-1.5">
        <Field label="מאגר"><RepoValue repo={p.repo} isPrivate={p.repoPrivate} /></Field>
        <Field label="ענפים">
          <Ltr className="font-code">{`${p.head ?? ''} → ${p.base ?? ''}`}</Ltr>
        </Field>
        {Number.isFinite(p.ahead) && <Field label="קומיטים">{p.ahead === 1 ? 'קומיט אחד' : `${p.ahead} קומיטים`}</Field>}
      </dl>
      {(p.title || p.draft) && (
        <div className="flex flex-wrap items-center gap-2">
          {p.title && <p dir="auto" className="min-w-0 break-words text-title-sm text-on-surface">{p.title}</p>}
          {p.draft && <Badge icon="edit_note">טיוטה</Badge>}
        </div>
      )}
      {p.body && <PrBody body={p.body} />}
      {files.length > 0 && (
        <div className="flex flex-col gap-1">
          <p className="text-label-md text-on-surface-variant">{filesCountText(files.length)}</p>
          <DiffViewer files={files} />
        </div>
      )}
    </div>
  )
}

function PrBody({ body }) {
  const id = useId()
  const [expanded, setExpanded] = useState(false)
  const text = String(body)
  const long = text.length > LONG_BODY_CHARS || text.split('\n').length > LONG_BODY_LINES
  return (
    <div className="flex flex-col gap-1.5">
      <p
        id={id}
        dir="auto"
        className={cx(
          'whitespace-pre-wrap break-words rounded-control bg-surface-container px-3 py-2 text-body-sm text-on-surface',
          long && !expanded && 'max-h-48 overflow-hidden'
        )}
      >
        {text}
      </p>
      {long && (
        <div>
          <ExpandToggle
            label={expanded ? 'הצגה מקוצרת' : 'הצגת התיאור המלא'}
            expanded={expanded}
            controls={id}
            onToggle={() => setExpanded((v) => !v)}
          />
        </div>
      )}
    </div>
  )
}

function filesCountText(n) {
  return n === 1 ? 'קובץ אחד' : `${n} קבצים`
}
