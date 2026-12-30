'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import Dialog from '@/components/ui/Dialog'
import EmptyState from '@/components/ui/EmptyState'
import Loader from '@/components/ui/Loader'
import RelativeTime from '@/components/ui/RelativeTime'
import ActionError from '@/components/admin/list/ActionError'
import { useLoadedData } from '@/components/admin/list/useListData'
import { STATUS_LABELS, STATUS_TONES } from '@/lib/bookSuggestions/rules'
import SuggestionDetails from './SuggestionDetails'
import { loadMySuggestions, loadUnseenCount, markSeen } from './bookSuggestionsApi'

function MySuggestionCard({ suggestion }) {
  return (
    <Card as="li" padding="sm" className="flex flex-col gap-3">
      <div>
        <h3 className="flex flex-wrap items-center gap-2 text-title-md text-on-surface">
          <span className="min-w-0 [overflow-wrap:anywhere]">{suggestion.bookName}</span>
          <Badge tone={STATUS_TONES[suggestion.status]}>{STATUS_LABELS[suggestion.status]}</Badge>
          {suggestion.unseen && <Badge tone="info">חדש</Badge>}
        </h3>
        <p className="text-body-sm text-on-surface-variant"><RelativeTime date={suggestion.createdAt} prefix="נשלחה" /></p>
      </div>
      {suggestion.replies.map((reply, index) => (
        <div key={index} className="rounded-(--radius-control) bg-secondary-container px-4 py-3 text-on-secondary-container">
          <p className="text-label-md">תגובת המנהלים · <RelativeTime date={reply.at} /></p>
          <p className="mt-1 whitespace-pre-wrap text-body-md [overflow-wrap:anywhere]">{reply.text}</p>
        </div>
      ))}
      <SuggestionDetails suggestion={suggestion} />
    </Card>
  )
}

function MySuggestionsDialog({ onClose, onSeen }) {
  const [cursors, setCursors] = useState([null])
  const before = cursors.at(-1)
  const loader = useCallback(() => loadMySuggestions(before), [before])
  const { status, data, error, retry } = useLoadedData(loader, { initial: null })
  const ready = status === 'ready'
  const suggestions = ready ? data.suggestions : []
  const hasPages = cursors.length > 1 || Boolean(data?.next)

  useEffect(() => {
    if (!ready) return
    const shown = data.suggestions.filter((item) => item.unseen).map(({ _id, revision }) => ({ _id, revision }))
    if (shown.length) markSeen(shown).then(onSeen, () => { /* יישאר חדש עד הפעם הבאה */ })
  }, [ready, data, onSeen])

  return (
    <Dialog
      title="הצעות הספרים שלי"
      onClose={onClose}
      footer={hasPages ? (
        <>
          <Button variant="text" disabled={cursors.length < 2 || status === 'loading'} onClick={() => setCursors(cursors.slice(0, -1))}>לעמוד הקודם</Button>
          <Button variant="text" disabled={!ready || !data.next} onClick={() => setCursors([...cursors, data.next])}>לעמוד הבא</Button>
        </>
      ) : undefined}
    >
      {status === 'error' && (
        <div className="flex flex-wrap items-center gap-3 pb-3">
          <ActionError error={{ text: error.message, sessionExpired: Boolean(error.sessionExpired) }} />
          <Button variant="tonal" size="sm" icon="refresh" onClick={retry}>נסה שוב</Button>
        </div>
      )}
      {status === 'loading' && <div className="flex justify-center py-8"><Loader /></div>}
      {ready && suggestions.length === 0 && (
        <EmptyState
          icon="lightbulb"
          title="עוד לא הצעת ספרים"
          description="אפשר להציע ספר חדש מדף הספרייה."
          actions={<Button variant="tonal" size="sm" href="/library/books">לדף הספרייה</Button>}
        />
      )}
      {suggestions.length > 0 && (
        <ul className="flex flex-col gap-3 pt-1">
          {suggestions.map((suggestion) => <MySuggestionCard key={suggestion._id} suggestion={suggestion} />)}
        </ul>
      )}
    </Dialog>
  )
}

/** אריח באזור האישי. העמודים נטענים בפתיחת החלון, והמונה נטען בנפרד. */
export default function MyBookSuggestions() {
  const [unseenCount, setUnseenCount] = useState(0)
  const [open, setOpen] = useState(false)
  const requestId = useRef(0)
  const refreshCount = useCallback(async () => {
    const id = ++requestId.current
    try {
      const { unseenCount: count } = await loadUnseenCount()
      if (id === requestId.current) setUnseenCount(count)
    } catch { /* שגיאת טעינת ההצעות מוצגת בחלון עצמו */ }
  }, [])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- עדכון המונה מתבצע אחרי בקשת הרשת
  useEffect(() => { refreshCount() }, [refreshCount])

  const news = unseenCount === 1 ? 'עדכון חדש אחד' : `${unseenCount} עדכונים חדשים`

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={unseenCount > 0 ? `הצעות הספרים שלי, ${news}` : undefined}
        className="relative flex flex-col items-center gap-3 rounded-xl bg-primary-container p-6 transition-all hover:bg-primary/20"
      >
        <span aria-hidden="true" className="material-symbols-outlined text-4xl text-primary">lightbulb</span>
        <span className="font-medium text-on-surface">הצעות הספרים שלי</span>
        {unseenCount > 0 && (
          <span aria-hidden="true" className="absolute left-2 top-2 flex h-6 min-w-6 items-center justify-center rounded-full bg-danger-600 px-1 text-xs font-bold text-white">
            {unseenCount}
          </span>
        )}
      </button>

      {open && <MySuggestionsDialog onClose={() => setOpen(false)} onSeen={refreshCount} />}
    </>
  )
}
