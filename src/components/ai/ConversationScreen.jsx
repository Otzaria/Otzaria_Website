'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Button from '@/components/ui/Button'
import ErrorNotice from '@/components/ui/ErrorNotice'
import Loader from '@/components/ui/Loader'
import Notice from '@/components/ui/Notice'
import { useAiStore, useConversationEvents, useThread } from './AiChatProvider'
import Composer from './Composer'
import ConversationHeader from './ConversationHeader'
import MessageThread from './MessageThread'
import RequestErrorNotice from './RequestErrorNotice'
import SidebarToggleButton from './SidebarToggleButton'
import { activeRunText } from './conversationListState'
import { hasActiveRun, retryableMessage, visibleMessages } from './threadState'
import { useModels } from './useModels'

const END_ANNOUNCEMENTS = {
  complete: 'התשובה הושלמה',
  stopped: 'התשובה נעצרה',
  error: 'אירעה שגיאה בתשובה',
  awaiting_approval: 'התשובה ממתינה לאישור פעולה',
}

function endAnnouncement(thread) {
  const shown = visibleMessages(thread.messages)
  const last = shown[shown.length - 1]
  return (last?.kind === 'assistant' && END_ANNOUNCEMENTS[last.status]) || 'התשובה הסתיימה'
}

/**
 * מסך שיחה (/library/ai/[id]): ראש השיחה, השרשור, ותיבת הכתיבה. המצב עצמו ב-store (aiChatStore), כך
 * שאם הגענו מ"שיחה חדשה" באמצע תשובה — הזרם החי כבר כאן. בזמן שהשיחה פתוחה — זרם הצופים (/events)
 * מעדכן תשובות של אחרים, כותרת ומצב ריצה.
 * @param {{ id: string }} props
 */
export default function ConversationScreen({ id }) {
  const store = useAiStore()
  const router = useRouter()
  const thread = useThread(id)
  const { model } = useModels()
  const [forkingId, setForkingId] = useState(null)
  const [actionError, setActionError] = useState(null)
  const [scrollSignal, setScrollSignal] = useState(0)

  useEffect(() => {
    store.loadThread(id, { silent: store.getThread(id).loaded })
  }, [store, id])
  useConversationEvents(id, thread.loaded)

  const conversation = thread.conversation
  const title = conversation?.title
  useEffect(() => {
    if (title) document.title = `${title} · Otzaria AI`
  }, [title])

  // גלילה לתחתית כשהשיחה נטענת לראשונה
  const [scrolledFor, setScrolledFor] = useState(null)
  if (thread.loaded && scrolledFor !== id) {
    setScrolledFor(id)
    setScrollSignal((s) => s + 1)
  }

  const running = hasActiveRun(thread) || thread.request !== 'idle'
  // הכרזה לקורא מסך רק במעברים (התחילה / הסתיימה) — לא על כל קטע טקסט
  const [prevRunning, setPrevRunning] = useState(running)
  const [announcement, setAnnouncement] = useState('')
  if (prevRunning !== running) {
    setPrevRunning(running)
    setAnnouncement(running ? 'התשובה נכתבת…' : endAnnouncement(thread))
  }

  const me = store.viewerName
  const otherRun = activeRunText(conversation?.activeRun, me)
  const busyText = thread.requestError?.kind === 'busy' && running ? thread.requestError.text : null
  const blockedReason = otherRun || busyText
  const retryMsg = retryableMessage(thread)

  const onSend = useCallback(
    async ({ text, attachmentIds, attachments, model: chosen }) => {
      setActionError(null)
      setScrollSignal((s) => s + 1)
      const r = await store.send(id, { text, attachmentIds, attachments, model: chosen })
      return { ok: r.ok }
    },
    [store, id],
  )

  const onFork = useCallback(
    async (message) => {
      setActionError(null)
      setForkingId(message.id)
      const r = await store.fork(id, { messageId: message.id, inclusive: true })
      setForkingId(null)
      if (r.ok) router.push(`/library/ai/${encodeURIComponent(r.conversation.id)}`)
      else setActionError(r.error || 'ההסתעפות נכשלה')
    },
    [store, id, router],
  )

  const onEdit = useCallback(
    async (message, text) => {
      setActionError(null)
      const r = await store.editAndResend(id, { messageId: message.id, text, model })
      if (!r.ok) return { ok: false, error: r.error || 'יצירת ההסתעפות נכשלה' }
      router.push(`/library/ai/${encodeURIComponent(r.conversationId)}`)
      return { ok: true }
    },
    [store, id, model, router],
  )

  const onDecide = useCallback(
    (message, action, decision) => store.decide(id, { messageId: message.id, toolUseId: action.toolUseId, decision }),
    [store, id],
  )

  if (thread.notFound) {
    return (
      <ScreenMessage>
        <Notice tone="warning" title="השיחה לא נמצאה">
          ייתכן שהקישור שגוי.
        </Notice>
        <Button href="/library/ai" variant="filled" icon="add">שיחה חדשה</Button>
      </ScreenMessage>
    )
  }
  if (!thread.loaded) {
    return (
      <ScreenMessage>
        {thread.loadError ? (
          <>
            <ErrorNotice text={thread.loadError} />
            <Button variant="outlined" icon="refresh" onClick={() => store.loadThread(id)}>נסה שוב</Button>
          </>
        ) : (
          <Loader size="md" label="טוען את השיחה…" />
        )}
      </ScreenMessage>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {conversation ? (
        <ConversationHeader conversation={conversation} forks={thread.forks} onRename={(t) => store.rename(id, t)} />
      ) : (
        <div className="flex h-14 shrink-0 items-center border-b border-outline-variant px-2"><SidebarToggleButton /></div>
      )}
      <MessageThread
        thread={thread}
        scrollSignal={scrollSignal}
        retryId={retryMsg?.id || null}
        retrying={thread.request === 'sending' && !thread.deciding}
        forkingId={forkingId}
        editDisabledReason={null}
        approvalDisabledReason={otherRun ? 'אפשר להכריע כשהתשובה הנוכחית תסתיים' : null}
        onRetry={() => store.retry(id, { model })}
        onFork={onFork}
        onEdit={onEdit}
        onDecide={onDecide}
      />
      <div className="shrink-0 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4">
        <div className="mx-auto w-full max-w-3xl">
          <Composer
            draftKey={`ai-chat:draft:${id}`}
            onSend={onSend}
            onStop={() => store.stop(id)}
            running={running}
            stopping={thread.stopping || Boolean(conversation?.activeRun?.stopRequested)}
            sending={thread.request === 'sending'}
            blockedReason={blockedReason}
            focusKey={id}
            // הגענו מ"שיחה חדשה" באמצע שליחה — הפוקוס חוזר לתיבת הכתיבה (הוא היה שם לפני המעבר)
            autoFocus={thread.request !== 'idle'}
            aboveSlot={
              (thread.requestError || actionError) && (
                <div className="flex flex-col gap-2">
                  <RequestErrorNotice error={thread.requestError} onDismiss={() => store.dismissError(id)} />
                  {actionError && <ErrorNotice text={actionError} />}
                </div>
              )
            }
          />
        </div>
      </div>
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
    </div>
  )
}

function ScreenMessage({ children }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-14 shrink-0 items-center px-2"><SidebarToggleButton /></div>
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-4 px-4">{children}</div>
    </div>
  )
}
