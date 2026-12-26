'use client'

import { useEffect, useMemo, useRef } from 'react'
import Button from '@/components/ui/Button'
import AssistantMessage from './AssistantMessage'
import ForkBanner from './ForkBanner'
import UserMessage from './UserMessage'
import { forksAt, toolResultsById, visibleMessages } from './threadState'
import { useStickToBottom } from './useStickToBottom'

/**
 * השרשור: אזור הגלילה של השיחה — פס ההסתעפות (אם יש), ההודעות, וההודעה שנשלחת עכשיו. גלילה אוטומטית
 * שלא נלחמת בקורא (useStickToBottom) וכפתור "לסוף השיחה" כשגללו למעלה.
 *
 * @param {{ thread: any, scrollSignal: any, retryId: string|null, retrying: boolean, forkingId: string|null,
 *   editDisabledReason: string|null, approvalDisabledReason: string|null,
 *   onRetry: () => void, onFork: (message: any) => void, onEdit: (message: any, text: string) => Promise<any>,
 *   onDecide: (message: any, action: any, decision: 'approve'|'reject') => Promise<unknown> }} props
 *   scrollSignal — כשמשתנה (שליחה, טעינה ראשונה) גוללים לתחתית בכל מקרה.
 */
export default function MessageThread({ thread, scrollSignal, retryId, retrying, forkingId, editDisabledReason, approvalDisabledReason, onRetry, onFork, onEdit, onDecide }) {
  const scrollRef = useRef(null)
  const contentRef = useRef(null)
  const { atBottom, scrollToBottom } = useStickToBottom(scrollRef, contentRef)
  const messages = useMemo(() => visibleMessages(thread.messages), [thread.messages])
  const results = useMemo(() => toolResultsById(thread.messages), [thread.messages])
  const approvalBusy = thread.request !== 'idle'

  useEffect(() => {
    scrollToBottom(false)
  }, [scrollSignal, scrollToBottom])

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={scrollRef} className="scrollbar-thin h-full overflow-y-auto" tabIndex={-1}>
        <div ref={contentRef} className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pt-4 pb-6">
          {thread.conversation?.forkedFrom && <ForkBanner forkedFrom={thread.conversation.forkedFrom} />}
          {messages.map((m) =>
            m.kind === 'user' ? (
              <UserMessage
                key={m.id}
                message={m}
                forks={forksAt(thread.forks, m.id)}
                onFork={() => onFork(m)}
                forking={forkingId === m.id}
                onEdit={(text) => onEdit(m, text)}
                editDisabledReason={editDisabledReason}
              />
            ) : (
              <AssistantMessage
                key={m.id}
                message={m}
                results={results}
                forks={forksAt(thread.forks, m.id)}
                canRetry={retryId === m.id}
                onRetry={onRetry}
                retrying={retrying}
                onFork={m.status === 'streaming' ? undefined : () => onFork(m)}
                forking={forkingId === m.id}
                onDecide={(action, decision) => onDecide(m, action, decision)}
                decidingId={thread.deciding}
                approvalBusy={approvalBusy}
                approvalDisabledReason={approvalDisabledReason}
              />
            ),
          )}
          {thread.pendingUser && <UserMessage message={thread.pendingUser} pending />}
        </div>
      </div>
      {!atBottom && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
          <Button variant="tonal" size="sm" icon="arrow_downward" className="pointer-events-auto shadow-raised" onClick={() => scrollToBottom(true)}>
            לסוף השיחה
          </Button>
        </div>
      )}
    </div>
  )
}
