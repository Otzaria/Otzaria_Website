import Skeleton from '@/components/ui/Skeleton'
import { cardClasses } from '@/components/ui/Card'
import { AdminHeaderSkeleton, TabsSkeleton } from '@/components/admin/list/AdminListSkeleton'
import { SCREEN_DESCRIPTION, SCREEN_TITLE, STATUS_TABS, TAB_LABELS } from '@/lib/bookSuggestions/adminQuery'

export const StatusTabsSkeleton = () => <TabsSkeleton labels={STATUS_TABS.map((status) => ({ label: TAB_LABELS[status], count: '00' }))} />

export function SuggestionCardsSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-3">
      {[0, 1].map((i) => (
        <div key={i} className={cardClasses({ padding: 'sm', className: 'flex flex-col gap-4' })}>
          <Skeleton className="h-6 w-56" />
          <Skeleton className="h-32" />
          <Skeleton className="h-20" />
          <Skeleton className="h-10 w-64" />
        </div>
      ))}
    </div>
  )
}

export function BookSuggestionsScreenSkeleton() {
  return (
    <div className="flex flex-col gap-5">
      <AdminHeaderSkeleton title={SCREEN_TITLE} description={SCREEN_DESCRIPTION} />
      <div aria-busy="true" className="flex flex-col gap-5">
        <p role="status" className="sr-only">טוען את ההצעות…</p>
        <StatusTabsSkeleton />
        <SuggestionCardsSkeleton />
      </div>
    </div>
  )
}
