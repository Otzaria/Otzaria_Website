'use client'

import { useCallback, useEffect, useState } from 'react'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import Dialog from '@/components/ui/Dialog'
import EmptyState from '@/components/ui/EmptyState'
import Loader from '@/components/ui/Loader'
import RelativeTime from '@/components/ui/RelativeTime'
import ActionError from '@/components/admin/list/ActionError'
import { STATUS_LABELS, STATUS_TONES } from '@/lib/bookSuggestions/rules'
import SuggestionDetails from './SuggestionDetails'
import { loadMySuggestions, markSeen } from './bookSuggestionsApi'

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

/**
 * "הצעות הספרים שלי" באזור האישי: אריח ב"פעולות מהירות" עם מספר התשובות החדשות, וחלון עם כל ההצעות ותגובות
 * המנהלים. פתיחת החלון מסמנת את מה שמוצג בו כ"נראה"; התג "חדש" נשאר עד שהחלון נסגר.
 */
export default function MyBookSuggestions() {
  const [data, setData] = useState(null) // { suggestions, asOf }
  const [error, setError] = useState(null)
  const [open, setOpen] = useState(false)
  const [seen, setSeen] = useState(false)

  const load = useCallback(async () => {
    try {
      const loaded = await loadMySuggestions()
      setData({ suggestions: loaded.suggestions, asOf: loaded.asOf })
      setSeen(false)
      setError(null)
    } catch (e) {
      setError({ text: e.message, sessionExpired: Boolean(e.sessionExpired) })
    }
  }, [])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- טעינה מהשרת בעליה; ה-setState אחרי await
  useEffect(() => { load() }, [load])

  const suggestions = data?.suggestions ?? []
  const unseenCount = seen ? 0 : suggestions.filter((s) => s.unseen).length

  // הסימון — גם כשהחלון נפתח לפני שהרשימה הגיעה
  const asOf = data?.asOf
  useEffect(() => {
    if (!open || !asOf || unseenCount === 0) return
    markSeen(asOf).then(() => setSeen(true), () => { /* יישאר חדש, ויסומן בפעם הבאה */ })
  }, [open, asOf, unseenCount])

  const news = unseenCount === 1 ? 'עדכון חדש אחד' : `${unseenCount} עדכונים חדשים`

  const close = () => {
    setOpen(false)
    load()
  }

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
          <span className="absolute left-2 top-2 flex size-6 items-center justify-center rounded-full bg-danger-600 text-xs font-bold text-white">
            {unseenCount}
          </span>
        )}
      </button>

      {open && (
        <Dialog title="הצעות הספרים שלי" onClose={close}>
          {error && (
            <div className="flex flex-wrap items-center gap-3 pb-3">
              <ActionError error={error} />
              <Button variant="tonal" size="sm" icon="refresh" onClick={load}>נסה שוב</Button>
            </div>
          )}
          {!data && !error && <div className="flex justify-center py-8"><Loader /></div>}
          {data && suggestions.length === 0 && (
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
      )}
    </>
  )
}
