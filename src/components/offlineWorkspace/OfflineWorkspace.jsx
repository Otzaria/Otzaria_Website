'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Button from '@/components/ui/Button'
import Notice from '@/components/ui/Notice'
import ProgressBar from '@/components/ui/ProgressBar'
import PageHeader from '@/components/ui/PageHeader'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import { useRequireAuth } from '@/hooks/useRequireAuth'
import { CHANGED, downloadRawCopies, listRecords, localOwner, rememberOwner } from '@/lib/offlineBooks/store'
import { offlineSupported } from '@/lib/offlineBooks/prepare'
import { syncAll } from '@/lib/offlineBooks/sync'
import { describeSyncResult, mergeWorkspace, pagesToPrepare, summarizeWorkspace, editorHref } from '@/lib/offlineBooks/workspace'
import { collectEditorAssets, fetchWorkspace, prepareWorkspacePage, prepareWorkspaceShell, readWorkspaceSnapshot, saveWorkspaceSnapshot } from '@/lib/offlineBooks/workspaceClient'
import WorkspaceBookCard from './WorkspaceBookCard'

const SYNC_INTERVAL_MS = 60000

const localFallbackSession = () => {
  const owner = localOwner()
  return owner ? { user: { id: owner, name: 'עותק מקומי', role: 'user' }, offline: true } : null
}

/**
 * מרכז העבודה המקומי: כל העמודים של המשתמש (תפוסים במרחב הציבורי + ספרים אישיים) במקום אחד,
 * הכנתם לעבודה בלי רשת וסנכרון הטיוטות. העריכה עצמה — בעורך הרגיל של האתר, באותו ממשק.
 * נפתח גם בלי רשת (מעותק שה-Service Worker מגיש), וזה גם מסך הבית של אפליקציית שולחן העבודה.
 */
export default function OfflineWorkspace() {
  const [fallback] = useState(localFallbackSession)
  const { session, status } = useRequireAuth({ localFallback: fallback })
  const userId = session?.user?._id || session?.user?.id
  // A session change must discard the previous account's list, snapshots and pending jobs.
  return <Workspace key={userId || 'anonymous'} session={session} status={status} userId={userId} />
}

function Workspace({ session, status, userId }) {
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const [online, setOnline] = useState(true)
  // השרת עצמו קובע אם יש חיבור מאומת: session של next-auth לא מתעדכן לבד אחרי חזרת רשת
  // כשהדף נפתח בלי רשת, ולכן מרכז העבודה בודק ישירות מול /api/user/offline-workspace.
  const [reachable, setReachable] = useState(false)
  const [needsLogin, setNeedsLogin] = useState(false)
  const [serverBooks, setServerBooks] = useState(null)
  const [cachedBooks, setCachedBooks] = useState(null)
  const [records, setRecords] = useState([])
  const [loadError, setLoadError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [progress, setProgress] = useState(null)
  const [message, setMessage] = useState(null)
  const [syncing, setSyncing] = useState(false)
  const assetsRef = useRef(null)
  const reachableRef = useRef(false)
  const supported = useMemo(() => typeof window !== 'undefined' && offlineSupported(), [])
  const connected = online && reachable

  const refreshLocal = useCallback(() => {
    try { setRecords(userId ? listRecords(userId) : []) } catch (error) { setLoadError(error.message) }
  }, [userId])

  const markReachable = useCallback(value => { reachableRef.current = value; setReachable(value) }, [])

  /** מחזיר true כשהשרת ענה למשתמש המחובר — רק אז מסנכרנים */
  const load = useCallback(async () => {
    if (!userId) return false
    refreshLocal()
    setCachedBooks(previous => previous || readWorkspaceSnapshot(userId))
    if (navigator.onLine === false) { markReachable(false); setLoading(false); return false }
    try {
      const result = await fetchWorkspace()
      if (!mounted.current) return false
      if (result.user?.id && result.user.id !== String(userId)) {
        // חשבון אחר מחובר כעת: לא מסנכרנים עותקים של החשבון הקודם בשמו
        markReachable(false)
        setLoadError('מחובר כעת חשבון אחר. העותקים המקומיים שייכים לחשבון שהכין אותם; התחברו אליו כדי לסנכרן.')
        return false
      }
      setServerBooks(result.books)
      saveWorkspaceSnapshot(userId, result.books)
      setLoadError(null)
      setNeedsLogin(false)
      markReachable(true)
      try { rememberOwner(userId) } catch { /* אחסון חסום — מוצג בהכנה */ }
      void prepareWorkspaceShell()
      return true
    } catch (error) {
      markReachable(false)
      if (error.status === 401) setNeedsLogin(true)
      // בלי רשת ממשיכים עם העותקים המקומיים בלבד
      else if (!(error instanceof TypeError) && error.name !== 'TimeoutError') setLoadError(error.message)
      return false
    } finally {
      setLoading(false)
    }
  }, [userId, refreshLocal, markReachable])

  // manual = לחיצה על "סנכרון עכשיו": רק אז מציגים תוצאה גם בהצלחה. סנכרון אוטומטי נשאר שקט.
  const sync = useCallback(async ({ manual = false } = {}) => {
    if (!userId || navigator.onLine === false || !reachableRef.current) return
    setSyncing(true)
    if (manual) setMessage(null)
    try {
      const result = await syncAll(userId)
      if (manual && mounted.current) setMessage(describeSyncResult(result))
    } catch (error) { setMessage({ tone: 'warning', text: error.message }) }
    finally { setSyncing(false); refreshLocal() }
  }, [userId, refreshLocal])

  useEffect(() => {
    const connectivity = () => setOnline(navigator.onLine !== false)
    queueMicrotask(connectivity)
    window.addEventListener('online', connectivity)
    window.addEventListener('offline', connectivity)
    return () => { window.removeEventListener('online', connectivity); window.removeEventListener('offline', connectivity) }
  }, [])

  useEffect(() => {
    if (status === 'loading') return
    const wake = () => { void load().then(ok => ok && sync()) }
    queueMicrotask(wake)
    window.addEventListener(CHANGED, refreshLocal)
    window.addEventListener('storage', refreshLocal)
    window.addEventListener('online', wake)
    // סנכרון ברקע כל עוד מרכז העבודה פתוח (באפליקציית שולחן העבודה הוא נשאר פתוח).
    // כשהשרת לא היה זמין — מנסים שוב להגיע אליו (למשל אחרי שינה של המחשב).
    const timer = setInterval(() => { if (reachableRef.current) void sync(); else wake() }, SYNC_INTERVAL_MS)
    return () => {
      window.removeEventListener(CHANGED, refreshLocal)
      window.removeEventListener('storage', refreshLocal)
      window.removeEventListener('online', wake)
      clearInterval(timer)
    }
  }, [status, load, sync, refreshLocal])

  const books = useMemo(() => mergeWorkspace(serverBooks || cachedBooks, records), [serverBooks, cachedBooks, records])
  const summary = useMemo(() => summarizeWorkspace(books), [books])

  const prepare = async bookPath => {
    const queue = pagesToPrepare(books, { bookPath })
    if (!queue.length) return
    setMessage(null)
    setProgress({ done: 0, total: queue.length, failed: 0 })
    let failed = 0
    let firstError = null
    try {
      if (!assetsRef.current) {
        setProgress(previous => ({ ...previous, phase: 'assets' }))
        assetsRef.current = await collectEditorAssets(editorHref(queue[0].bookPath, queue[0].pageNumber))
      }
      for (let index = 0; index < queue.length; index++) {
        if (!mounted.current) break
        if (navigator.onLine === false) { firstError ??= 'החיבור נותק. ההכנה תימשך כשתלחצו שוב.'; failed += queue.length - index; break }
        const { bookPath: path, pageNumber } = queue[index]
        try {
          await prepareWorkspacePage({ user: { id: String(userId), name: session.user.name }, bookPath: path, pageNumber, extraAssets: assetsRef.current })
        } catch (error) {
          failed++
          firstError ??= `עמוד ${pageNumber}: ${error.message}`
        }
        setProgress({ done: index + 1, total: queue.length, failed })
        refreshLocal()
      }
    } finally {
      setProgress(null)
      refreshLocal()
    }
    setMessage(failed
      ? { tone: 'warning', text: `${queue.length - failed} עמודים הוכנו, ${failed} נכשלו. ${firstError || ''}` }
      : { tone: 'info', text: `${queue.length} עמודים מוכנים לעבודה בלי רשת.` })
  }

  if (status === 'loading' || (loading && !records.length && !serverBooks)) {
    return <main id="main-content" className="flex min-h-[60vh] items-center justify-center"><LoadingSpinner message="טוען את העמודים שלך..." size="lg" /></main>
  }

  const busy = Boolean(progress)
  return (
    <main id="main-content" className="mx-auto w-full max-w-6xl px-4 py-6 md:py-10" aria-busy={busy || undefined}>
      <PageHeader
        title="מרכז העבודה המקומי"
        subtitle="כל העמודים שלך במרחב הציבורי ובספרים האישיים: הכנה לעבודה בלי רשת, עריכה באותו עורך וסנכרון אוטומטי כשהחיבור חוזר."
        actions={
          <div className="flex flex-wrap justify-center gap-2">
            {connected && summary['not-prepared'] > 0 && (
              <Button icon="download" disabled={busy || !supported} onClick={() => prepare(null)}>הכנת כל העמודים ({summary['not-prepared']})</Button>
            )}
            <Button variant="tonal" icon="sync" loading={syncing} disabled={!connected || busy} onClick={() => void sync({ manual: true })}>
              {syncing ? 'מסנכרן...' : 'סנכרון עכשיו'}
            </Button>
            {userId && <Button variant="outlined" icon="save" onClick={() => downloadRawCopies(userId)}>גיבוי העותקים</Button>}
          </div>
        }
      />

      <div className="mt-6 flex flex-col gap-3">
        {!supported && <Notice tone="error" title="הדפדפן אינו תומך בעבודה מקומית">נדרש דפדפן מעודכן בחיבור HTTPS, או אפליקציית שולחן העבודה של אוצריא.</Notice>}
        {needsLogin && online && (
          <Notice tone="warning" title="נדרשת התחברות מחדש" action={<Button size="sm" href={`/auth/login?callbackUrl=${encodeURIComponent('/library/books/offline-workspace')}`}>התחברות</Button>}>
            השינויים שמורים במכשיר. התחברו לאותו חשבון כדי לסנכרן אותם.
          </Notice>
        )}
        {!loading && !connected && !needsLogin && <Notice tone="info" title="אין חיבור לשרת">מוצגים העמודים שהוכנו במכשיר. אפשר לערוך אותם; הסנכרון יתבצע אוטומטית כשהחיבור יחזור.</Notice>}
        {loadError && <Notice tone="error" role="alert">{loadError}</Notice>}
        {message && <Notice tone={message.tone}>{message.text}</Notice>}
        {progress && (
          <div className="rounded-xl border border-outline-subtle p-3">
            <p id="workspace-progress" className="mb-2 text-body-sm">
              {progress.phase === 'assets' ? 'מוריד את קובצי העורך...' : `מכין עמודים: ${progress.done} מתוך ${progress.total}`}
            </p>
            <ProgressBar value={progress.done} max={progress.total} labelledBy="workspace-progress" />
          </div>
        )}
        <p className="text-body-sm text-on-surface-variant" role="status">
          {summary.total} עמודים · {summary.ready} מוכנים במכשיר · {summary.draft} ממתינים לסנכרון{summary.problem ? ` · ${summary.problem} דורשים טיפול` : ''}
        </p>
      </div>

      <div className="mt-4 flex flex-col gap-4">
        {books.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-outline-subtle p-8 text-center text-on-surface-variant">
            {connected ? 'אין לך עמודים בטיפול. תפסו עמוד בספרייה או העלו ספר אישי, והוא יופיע כאן.' : 'לא הוכנו עמודים במכשיר הזה.'}
          </p>
        ) : books.map(book => (
          <WorkspaceBookCard key={book.id} book={book} online={connected && supported} busy={busy} onPrepareBook={prepare} />
        ))}
      </div>
    </main>
  )
}
