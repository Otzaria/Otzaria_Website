'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import EmptyState from '@/components/ui/EmptyState'
import TabLinks from '@/components/ui/TabLinks'
import { useToast } from '@/components/ui/Toast'
import { requestJson } from '@/components/admin/list/adminRequest'
import AdminScreenHeader from '@/components/admin/list/AdminScreenHeader'
import ListPager from '@/components/admin/list/ListPager'
import LoadError from '@/components/admin/list/LoadError'
import { useBusyIds } from '@/components/admin/list/useBusyIds'
import { useFocusAfterRemove } from '@/components/admin/list/useFocusAfterRemove'
import { useLoadedData } from '@/components/admin/list/useListData'
import { useUrlQuery } from '@/components/admin/list/useUrlQuery'
import { refreshAdminBadgeCounts } from '@/components/admin/shell/useAdminBadgeCounts'
import {
  DONE_TEXT, EMPTY_TEXT, LIST_URL, SCREEN_DESCRIPTION, SCREEN_TITLE, STATUS_TABS, TAB_LABELS, countText, listUrl, pageInfo,
  parseSuggestionsQuery, serializeSuggestionsQuery,
} from '@/lib/bookSuggestions/adminQuery'
import SuggestionCard from './SuggestionCard'
import { StatusTabsSkeleton, SuggestionCardsSkeleton } from './BookSuggestionsSkeleton'

const TITLE_ID = 'book-suggestions-title'
const LIST_ID = 'book-suggestions-list'
const EMPTY = { suggestions: [], counts: null, total: 0, pageSize: 1 }

/** "הצעות ספרים" (/library/admin/book-suggestions): לשונית לכל מצב, ובכל כרטיס — אישור, דחייה ותגובה למציע. */
export default function BookSuggestionsScreen() {
  const toast = useToast()
  const pathname = usePathname()
  const [query, setQuery] = useUrlQuery(parseSuggestionsQuery, serializeSuggestionsQuery)
  const url = listUrl(query)
  const loader = useCallback(() => requestJson(url, { fallback: 'לא הצלחנו לטעון את ההצעות.', cache: 'no-store' }), [url])
  const { data, setData, status, error, refresh, retry } = useLoadedData(loader, {
    initial: EMPTY,
    onRefreshError: (_, again) => toast.show({ tone: 'error', message: 'לא הצלחנו לרענן את הרשימה.', action: { label: 'נסה שוב', onClick: again } }),
  })
  const { listRef, beforeRemove } = useFocusAfterRemove({ rowAttr: 'data-suggestion', fallbackId: LIST_ID })
  const { busy, track } = useBusyIds()
  const [errors, setErrors] = useState({})
  const currentView = useRef({ query, refresh })
  useLayoutEffect(() => { currentView.current = { query, refresh } }, [query, refresh])

  const { suggestions, counts, total, pageSize } = data
  const ready = status === 'ready'
  const page = pageInfo(query.page, total, pageSize, suggestions.length)

  // הכרטיס האחרון בעמוד האחרון טופל — לעמוד שקיים
  useEffect(() => {
    if (ready && suggestions.length === 0 && query.page > 1) setQuery({ ...query, page: Math.min(query.page - 1, page.pageCount) })
  }, [ready, suggestions.length, query, page.pageCount, setQuery])

  const decide = async (suggestion, action, reply) => {
    const id = suggestion._id
    if (busy.has(id)) return false
    setErrors((all) => ({ ...all, [id]: null }))
    let updated
    try {
      ({ suggestion: updated } = await track([id], () => requestJson(`${LIST_URL}/${id}`, {
        method: 'PATCH', body: { action, reply, revision: suggestion.revision }, fallback: 'הפעולה לא הצליחה. נסה שוב.',
      })))
    } catch (e) {
      setErrors((all) => ({ ...all, [id]: { text: e.message, sessionExpired: Boolean(e.sessionExpired) } }))
      if (e.status === 409) currentView.current.refresh()
      return false
    }
    const view = currentView.current
    if (view.query.page === query.page && view.query.status === query.status) {
      const stays = query.status === 'all' || updated.status === query.status
      if (!stays) beforeRemove([id])
      setData((d) => ({ ...d, suggestions: d.suggestions.flatMap((s) => (s._id === id ? (stays ? [updated] : []) : [s])) }))
    }
    toast.show({ message: `${DONE_TEXT[action]} — ${updated.bookName}` })
    refreshAdminBadgeCounts()
    view.refresh()
    return true
  }

  const goToPage = (n) => {
    setQuery({ ...query, page: n }, { push: true })
    document.getElementById(TITLE_ID)?.focus()
  }

  return (
    <div className="flex flex-col gap-5">
      <AdminScreenHeader id={TITLE_ID} title={SCREEN_TITLE} description={SCREEN_DESCRIPTION}
        menuItems={[{ id: 'refresh', icon: 'refresh', label: 'רענן', onSelect: refresh }]} />

      {status === 'error' ? (
        <LoadError error={error} title="לא הצלחנו לטעון את ההצעות"
          sessionText="התחבר מחדש כדי לראות את ההצעות. אחרי ההתחברות תחזור לכאן." onRetry={retry} />
      ) : (
        <>
          {counts ? (
            <TabLinks label="מצב ההצעה" activeId={query.status} items={STATUS_TABS.map((id) => ({
              id, href: `${pathname}${serializeSuggestionsQuery({ status: id, page: 1 })}`, label: TAB_LABELS[id], count: counts[id],
            }))} />
          ) : <StatusTabsSkeleton />}

          <section id={LIST_ID} tabIndex={-1} aria-labelledby={TITLE_ID} aria-busy={!ready || undefined} className="flex min-w-0 flex-col gap-3 outline-none">
            <p role="status" className={ready ? 'text-body-sm text-on-surface-variant' : 'sr-only'}>{ready ? countText(total) : 'טוען את ההצעות…'}</p>
            {!ready && <SuggestionCardsSkeleton />}
            {ready && suggestions.length === 0 && <EmptyState icon="task_alt" {...EMPTY_TEXT[query.status]} />}
            {ready && suggestions.length > 0 && (
              <ul ref={listRef} aria-label={TAB_LABELS[query.status]} className="flex flex-col gap-3">
                {suggestions.map((suggestion) => (
                  <SuggestionCard key={suggestion._id} suggestion={suggestion} busy={busy.has(suggestion._id)} error={errors[suggestion._id]} onDecide={decide} />
                ))}
              </ul>
            )}
            {ready && <ListPager page={page} onChange={goToPage} prefix="הצעות" />}
          </section>
        </>
      )}
    </div>
  )
}
