'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import Button from '@/components/ui/Button'
import Loader from '@/components/ui/Loader'
import ErrorNotice from '@/components/ui/ErrorNotice'
import SearchField from '@/components/ui/SearchField'
import { groupByPeriod } from '@/lib/ai/conversationList'
import { useAiStore, useConversationList } from './AiChatProvider'
import ConversationListItem from './ConversationListItem'
import UsageDialog from './UsageDialog'

/**
 * סרגל השיחות (כמו ב-claude.ai / ChatGPT): "שיחה חדשה", חיפוש (בשרת, אחרי השהיה), כל השיחות של כולם
 * מקובצות לפי תקופה (היום / אתמול / …), טעינת עמודים נוספים בגלילה (וגם בכפתור), ובתחתית — "שימוש".
 *
 * @param {{ onNavigate?: () => void, onCollapse?: () => void, collapseLabel?: string, headingId?: string }} props
 *   onNavigate — בטלפון: סוגר את המגירה אחרי בחירה. onCollapse — כפתור הסתרת הסרגל / סגירת המגירה.
 */
export default function ConversationSidebar({ onNavigate, onCollapse, collapseLabel = 'הסתרת רשימת השיחות', headingId }) {
  const store = useAiStore()
  const list = useConversationList()
  const params = useParams()
  const activeId = typeof params?.id === 'string' ? decodeURIComponent(params.id) : null
  const [usageOpen, setUsageOpen] = useState(false)
  const sentinelRef = useRef(null)
  // "עכשיו" לקיבוץ — זמן העדכון האחרון של הרשימה (רענון תקופתי), לא שעון בכל רינדור
  const groups = useMemo(() => groupByPeriod(list.items, list.fetchedAt || 0), [list.items, list.fetchedAt])

  // טעינת העמוד הבא כשסוף הרשימה נראה
  useEffect(() => {
    const el = sentinelRef.current
    if (!el || !list.nextCursor || typeof IntersectionObserver === 'undefined') return undefined
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) store.loadMore()
    }, { rootMargin: '200px' })
    io.observe(el)
    return () => io.disconnect()
  }, [store, list.nextCursor])

  const searching = Boolean(list.q)

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface-container-low">
      <div className="flex items-center gap-2 px-3 pt-3">
        <h2 id={headingId} className="sr-only">שיחות</h2>
        <Button href="/library/ai" variant="tonal" size="sm" icon="add" className="flex-1" onClick={onNavigate}>
          שיחה חדשה
        </Button>
        {onCollapse && <Button variant="text" size="sm" icon="menu" iconOnly aria-label={collapseLabel} aria-expanded onClick={onCollapse} />}
      </div>

      <div className="px-3 pt-3 pb-2">
        <SearchField label="חיפוש בשיחות" value={list.q} onSearch={(q) => store.loadList(q)} placeholder="חיפוש בשיחות" delay={350} shortcut={null} />
      </div>

      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-2 pb-3" aria-busy={list.loading || undefined}>
        {list.loading && !list.items.length && (
          <div className="flex justify-center py-8">
            <Loader size="md" label="טוען שיחות…" />
          </div>
        )}
        {list.error && (
          <div className="px-1 py-2">
            <ErrorNotice text={list.error} />
            <Button variant="text" size="sm" icon="refresh" className="mt-2" onClick={() => store.loadList(list.q)}>
              נסה שוב
            </Button>
          </div>
        )}
        {!list.loading && !list.error && list.loaded && !list.items.length && (
          <p className="px-3 py-6 text-center text-body-sm text-on-surface-variant" role="status">
            {searching ? 'לא נמצאו שיחות' : 'עדיין אין שיחות. אפשר להתחיל שיחה חדשה.'}
          </p>
        )}
        {groups.map((g) => (
          <section key={g.id} aria-labelledby={`ai-period-${g.id}`} className="mt-3 first:mt-1">
            <h3 id={`ai-period-${g.id}`} className="px-3 pb-1 text-label-sm text-on-surface-variant">
              {g.label}
            </h3>
            <ul className="flex flex-col gap-0.5">
              {g.items.map((c) => (
                <ConversationListItem key={c.id} conversation={c} active={c.id === activeId} onNavigate={onNavigate} />
              ))}
            </ul>
          </section>
        ))}
        {list.nextCursor && (
          <div ref={sentinelRef} className="flex justify-center py-3">
            <Button variant="text" size="sm" loading={list.loadingMore} onClick={() => store.loadMore()}>
              שיחות נוספות
            </Button>
          </div>
        )}
      </div>

      <div className="border-t border-outline-variant px-3 py-2">
        <Button variant="text" size="sm" icon="bar_chart" fullWidth onClick={() => setUsageOpen(true)}>
          שימוש ומכסות
        </Button>
      </div>
      {usageOpen && <UsageDialog onClose={() => setUsageOpen(false)} />}
    </div>
  )
}
