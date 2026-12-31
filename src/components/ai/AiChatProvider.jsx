'use client'

import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react'
import { createAiChatStore } from './aiChatStore'

const AiChatContext = createContext(null)

/**
 * מחזיק את ה-store של הצ'אט (aiChatStore) — פעם אחת לכל ביקור ב-/library/ai. יושב ב-layout, ולכן שורד
 * מעבר בין "שיחה חדשה" לשיחה עצמה (ראו ההערה בראש aiChatStore.js).
 * @param {{ viewerName: string, children: import('react').ReactNode }} props
 */
export default function AiChatProvider({ viewerName, children }) {
  const [store] = useState(() => createAiChatStore({ viewerName }))
  return <AiChatContext.Provider value={store}>{children}</AiChatContext.Provider>
}

/** @returns {ReturnType<typeof createAiChatStore>} */
export function useAiStore() {
  const store = useContext(AiChatContext)
  if (!store) throw new Error('useAiStore מחוץ ל-AiChatProvider')
  return store
}

/** מצב שיחה אחת (מתעדכן בכל אירוע שלה) */
export function useThread(id) {
  const store = useAiStore()
  return useSyncExternalStore(
    store.subscribe,
    () => store.getThread(id),
    () => store.getThread(id),
  )
}

/** רשימת השיחות בסרגל */
export function useConversationList() {
  const store = useAiStore()
  return useSyncExternalStore(store.subscribe, store.getList, store.getList)
}

/** זרם הצופים של שיחה פתוחה (מתחבר מחדש בעצמו; משתחרר כשהשיחה נסגרת) */
export function useConversationEvents(id, enabled = true) {
  const store = useAiStore()
  useEffect(() => {
    if (!id || !enabled) return undefined
    return store.retainFeed(id)
  }, [store, id, enabled])
}
