'use client'

import { useId, useState } from 'react'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import RelativeTime from '@/components/ui/RelativeTime'
import { FIELD_LABEL_COMPACT, fieldClasses } from '@/components/ui/fieldStyles'
import ActionError from '@/components/admin/list/ActionError'
import SuggestionDetails from '@/components/library/bookSuggestions/SuggestionDetails'
import { LIMITS, STATUS_LABELS, STATUS_TONES } from '@/lib/bookSuggestions/rules'

/**
 * הצעה אחת: מי הציע, פרטי הספר, מה כבר נענה, ושדה תגובה. אישור ודחייה שולחים גם את התגובה, אם נכתבה.
 * @param {{ suggestion: any, busy: boolean, error: any, onDecide: (suggestion: any, action: string, reply: string) => Promise<boolean> }} props
 */
export default function SuggestionCard({ suggestion, busy, error, onDecide }) {
  const titleId = useId()
  const replyId = useId()
  const [reply, setReply] = useState('')
  const pending = suggestion.status === 'pending'
  const decide = async (action) => {
    if (await onDecide(suggestion, action, action === 'reopen' ? '' : reply)) {
      if (action !== 'reopen') setReply('')
    }
  }
  const button = (action, label, props) => (
    <Button size="sm" onClick={() => decide(action)} softDisabled={busy} aria-label={`${label} — ${suggestion.bookName}`} {...props}>{label}</Button>
  )

  return (
    <Card as="li" data-suggestion={suggestion._id} tabIndex={-1} aria-labelledby={titleId} padding="sm"
      className="flex min-w-0 flex-col gap-4 outline-none focus-visible:outline-2 focus-visible:outline-primary">
      <div>
        <h2 id={titleId} className="flex flex-wrap items-center gap-2 text-title-md text-on-surface">
          <span className="min-w-0 [overflow-wrap:anywhere]">{suggestion.bookName}</span>
          <Badge tone={STATUS_TONES[suggestion.status]}>{STATUS_LABELS[suggestion.status]}</Badge>
        </h2>
        <p className="flex flex-wrap gap-x-1 text-body-sm text-on-surface-variant">
          <bdi>{suggestion.userName || 'משתמש לא ידוע'}</bdi><span aria-hidden="true">·</span><RelativeTime date={suggestion.createdAt} prefix="נשלחה" />
          {suggestion.decidedAt && <><span aria-hidden="true">·</span><span>החלטה: <bdi>{suggestion.decidedByName}</bdi>, <RelativeTime date={suggestion.decidedAt} /></span></>}
        </p>
      </div>

      <SuggestionDetails
        suggestion={suggestion}
        linkNote={suggestion.linkStatus === 'unverified' && <Badge tone="warning" className="ms-2">לא נבדק אוטומטית, כדאי לפתוח</Badge>}
      />

      {suggestion.replies.map((item, index) => (
        <div key={index} className="rounded-(--radius-control) bg-surface-container-low px-3 py-2 text-body-sm">
          <p className="text-on-surface-variant"><bdi>{item.byName || 'מנהל'}</bdi> · <RelativeTime date={item.at} /></p>
          <p className="whitespace-pre-wrap text-on-surface [overflow-wrap:anywhere]">{item.text}</p>
        </div>
      ))}

      <div className="flex flex-col gap-3 border-t border-outline-variant pt-3">
        <div>
          <label htmlFor={replyId} className={FIELD_LABEL_COMPACT}>תגובה למציע<span className="sr-only">{` — ${suggestion.bookName}`}</span></label>
          {suggestion.notifyByEmail && <p className="mb-2 text-body-sm text-on-surface-variant">המציע ביקש לקבל את התשובה גם במייל.</p>}
          <textarea id={replyId} rows={2} value={reply} maxLength={LIMITS.reply} disabled={busy} onChange={(e) => setReply(e.target.value)}
            className={fieldClasses({ className: 'py-3' })} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {pending && button('approve', 'אשר', { variant: 'filled', icon: 'check' })}
          {pending && button('reject', 'אל תאשר', { variant: 'outlined', icon: 'close' })}
          {button('reply', 'שלח תגובה בלבד', { variant: 'tonal', icon: 'reply', softDisabled: busy || !reply.trim() })}
          {!pending && button('reopen', 'החזר לממתינות', { variant: 'text', icon: 'undo' })}
        </div>
      </div>
      <ActionError error={error} />
    </Card>
  )
}
