'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import AppIcon from '@/components/ui/AppIcon'
import { NEW_CHAT } from './aiChatStore'
import { useAiStore, useThread } from './AiChatProvider'
import Composer from './Composer'
import ConversationScreen from './ConversationScreen'
import RequestErrorNotice from './RequestErrorNotice'
import SharedVisibilityNotice from './SharedVisibilityNotice'
import SidebarToggleButton from './SidebarToggleButton'

/**
 * מסך "שיחה חדשה" (/library/ai): ברכה, הודעה שהשיחות משותפות, ותיבת הכתיבה.
 *
 * שליחה: store.send(null) יוצר את השיחה, פותח את זרם התשובה (בתוך ה-store שב-layout) וחוזר כשהשרת קיבל
 * את ההודעה — ורק אז router.replace לכתובת השיחה. ה-layout (וה-store) לא נטענים מחדש במעבר, ולכן מסך
 * השיחה ממשיך את אותו זרם חי. replace ולא push — "אחורה" לא חוזר למסך ריק של שיחה שכבר נשלחה.
 * עד שהניווט מסתיים (בקשת שרת לדף החדש) — המסך הזה כבר מציג את השיחה עצמה מאותו store, כדי שלא יהבהב
 * מסך ברכה ריק בין השליחה למעבר.
 */
export default function NewChatScreen() {
  const store = useAiStore()
  const router = useRouter()
  const state = useThread(NEW_CHAT)
  const [sentId, setSentId] = useState(null)

  useEffect(() => {
    document.title = 'שיחה חדשה · Otzaria AI'
  }, [])

  const onSend = useCallback(
    async ({ text, attachmentIds, attachments, model }) => {
      const r = await store.send(null, { text, attachmentIds, attachments, model })
      if (r.ok && r.conversationId) {
        setSentId(r.conversationId)
        router.replace(`/library/ai/${encodeURIComponent(r.conversationId)}`)
      }
      return { ok: r.ok }
    },
    [store, router],
  )

  if (sentId) return <ConversationScreen id={sentId} />

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-14 shrink-0 items-center gap-2 px-2 sm:px-4">
        <SidebarToggleButton />
      </div>
      <div className="scrollbar-thin flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center gap-3 px-4 py-8 text-center">
          <AppIcon name="auto_awesome" className="text-icon-xl text-primary" />
          <h1 className="font-display text-headline-md text-on-surface">במה אפשר לעזור?</h1>
          <p className="max-w-xl text-body-md text-on-surface-variant">
            Otzaria AI עונה על שאלות, קורא מסמכים ותמונות שמצרפים, ומכיר את מאגרי הקוד של אוצריא בגיטהאב.
            כתיבה לגיטהאב (קומיט או Pull Request) מתבצעת רק אחרי אישור מפורש.
          </p>
        </div>
      </div>
      <div className="shrink-0 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-2">
          <SharedVisibilityNotice />
          <Composer
            draftKey="ai-chat:draft:new"
            onSend={onSend}
            sending={state.request === 'sending'}
            autoFocus
            aboveSlot={state.requestError && <RequestErrorNotice error={state.requestError} onDismiss={() => store.dismissError(NEW_CHAT)} />}
          />
        </div>
      </div>
    </div>
  )
}
