// סנכרון הלוחות — מנהל כללי בלבד (ה-proxy חוסם את השאר, ו-/api/ingest/control בודק שוב). כששירות הקליטה כבוי — 404,
// כמו כל ה-routes שלו. המסך עצמו — components/admin/boardSync/BoardSyncScreen.
import { notFound } from 'next/navigation'
import BoardSyncScreen from '@/components/admin/boardSync/BoardSyncScreen'
import { isIngestRouteEnabled } from '@/lib/ingest/flags'
import { adminPageTitle } from '@/lib/adminPageTitles'

export const metadata = { title: adminPageTitle('board-sync') }

export const dynamic = 'force-dynamic'

export default function BoardSyncPage() {
  if (!isIngestRouteEnabled()) notFound()
  return <BoardSyncScreen />
}
