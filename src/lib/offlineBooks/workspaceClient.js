// צד הדפדפן של מרכז העבודה המקומי: טעינת רשימת העמודים, הכנת עמודים בלי לפתוח את העורך,
// ושמירת מעטפת מרכז העבודה עצמו כדי שייפתח גם בלי רשת (באתר ובאפליקציית שולחן העבודה).
import { offlineAsset } from './assets'
import { CACHE_PREFIX, ensureOfflineWorker, offlineSupported, preparePage } from './prepare'
import { editorHref } from './workspace'

export const WORKSPACE_PATH = '/library/books/offline-workspace'
const WORKSPACE_CACHE_KEY = 'otzaria:offline-book:workspace-cache'

async function readJson(response, fallback) {
  const result = await response.json().catch(() => null)
  if (!response.ok || !result?.success) {
    const error = new Error(result?.error || fallback)
    error.status = response.status
    throw error
  }
  return result
}

// עותק אחרון של רשימת השרת — כדי שבלי רשת יוצגו שמות הספרים, סוגם (אישי/ציבורי) ועמודים שלא הוכנו.
// ה-localStorage משותף (כ-5MB) עם טיוטות לא מסונכרנות, ולכן העותק קומפקטי ומוגבל בגודלו:
// עמוד נשמר כ-[מספר, בטיפולי(1)/פנוי(0), שלי(1)/לא(0)], לכל ספר עד SNAPSHOT_MAX_PAGES_PER_BOOK
// עמודים (קודם אלה שבטיפול המשתמש), והעותק כולו עד SNAPSHOT_MAX_CHARS. חריגה = מדלגים
// על השמירה (ומוחקים עותק ישן) במקום להצר את מקום הטיוטות.
export const SNAPSHOT_MAX_PAGES_PER_BOOK = 300
export const SNAPSHOT_MAX_CHARS = 100000
const snapshotKey = userId => `otzaria:offline-book:workspace:${userId}`

export function compactWorkspaceSnapshot(books) {
  return books.map(book => {
    const pages = [...book.pages]
      .sort((a, b) => Number(Boolean(b.mine)) - Number(Boolean(a.mine)) || a.pageNumber - b.pageNumber)
      .slice(0, SNAPSHOT_MAX_PAGES_PER_BOOK)
      .sort((a, b) => a.pageNumber - b.pageNumber)
      .map(page => [page.pageNumber, page.status === 'in-progress' ? 1 : 0, page.mine ? 1 : 0])
    return { id: book.id, name: book.name, path: book.path, personal: book.personal, totalPages: book.totalPages, completedPages: book.completedPages, pages }
  })
}
const expandPage = page => Array.isArray(page)
  ? { pageNumber: page[0], status: page[1] ? 'in-progress' : 'available', mine: Boolean(page[2]) }
  : page

export function saveWorkspaceSnapshot(userId, books) {
  try {
    const payload = JSON.stringify({ v: 2, savedAt: Date.now(), books: compactWorkspaceSnapshot(books) })
    if (payload.length > SNAPSHOT_MAX_CHARS) { localStorage.removeItem(snapshotKey(userId)); return }
    localStorage.setItem(snapshotKey(userId), payload)
  } catch { /* מכסה מלאה: הרשימה אינה קריטית */ }
}
export function readWorkspaceSnapshot(userId) {
  try {
    const value = JSON.parse(localStorage.getItem(snapshotKey(userId)) || 'null')
    if (!Array.isArray(value?.books)) return null
    return value.books.map(book => ({ ...book, pages: Array.isArray(book.pages) ? book.pages.map(expandPage) : [] }))
  } catch { return null }
}

export async function fetchWorkspace() {
  const response = await fetch('/api/user/offline-workspace', { cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(20000) })
  return readJson(response, 'טעינת רשימת העמודים נכשלה')
}

const isAsset = url => url.origin === location.origin && (/^\/_next\/static\//.test(url.pathname) || /^\/fonts\//.test(url.pathname))

/**
 * טוען עורך אמיתי ב-iframe נסתר ואוסף את הקבצים שהוא הוריד — כולל חבילות שנטענות בעצלות,
 * שאינן מופיעות ב-HTML. כך עמוד שהוכן ממרכז העבודה נפתח בלי רשת בדיוק כמו עמוד שהוכן מהעורך.
 * העורך בצפייה בלבד: אין תפיסה, שמירה או כתיבה לשרת בלי פעולת משתמש.
 */
export function collectEditorAssets(href, { settleMs = 4000, timeoutMs = 45000 } = {}) {
  return new Promise(resolve => {
    const frame = document.createElement('iframe')
    frame.setAttribute('aria-hidden', 'true')
    frame.tabIndex = -1
    frame.style.cssText = 'position:fixed;inset-inline-start:-10000px;top:0;width:1280px;height:800px;border:0;visibility:hidden'
    let done = false
    const finish = () => {
      if (done) return
      done = true
      const urls = new Set()
      try {
        const win = frame.contentWindow
        win.performance.getEntriesByType('resource').forEach(entry => {
          const url = new URL(entry.name, location.origin)
          if (isAsset(url)) urls.add(url.href)
        })
        win.document.querySelectorAll('script[src],link[rel="stylesheet"][href]').forEach(el => {
          const url = new URL(el.src || el.href, location.origin)
          if (isAsset(url)) urls.add(url.href)
        })
      } catch { /* עמוד שגיאה/הפניה — מסתפקים בקבצים שב-HTML */ }
      frame.remove()
      resolve([...urls])
    }
    const timer = setTimeout(finish, timeoutMs)
    frame.addEventListener('load', () => setTimeout(() => { clearTimeout(timer); finish() }, settleMs), { once: true })
    frame.src = href
    document.body.appendChild(frame)
  })
}

/** מכין עמוד אחד לעבודה מקומית: אותם נתונים שהעורך מעביר ל-preparePage */
export async function prepareWorkspacePage({ user, bookPath, pageNumber, extraAssets = [] }) {
  const editor = await readJson(await fetch(`/api/book/${encodeURIComponent(bookPath)}/editor?page=${pageNumber}&expectedUserId=${encodeURIComponent(user.id)}`, {
    cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(20000),
  }), 'טעינת העמוד נכשלה')
  // The editor endpoint already includes the complete content, scan and version in one snapshot.
  return preparePage({ user, bookPath, pageNumber, book: editor.book, data: editor.data, extraAssets })
}

/**
 * שומר את מעטפת מרכז העבודה ואת הקבצים שלה במטמון חדש, ורק אחרי הצלחה מוחק את הקודם.
 * נכשל בשקט (מחזיר false): מרכז העבודה ממשיך לעבוד ברשת גם בלי עותק מקומי של עצמו.
 */
export async function prepareWorkspaceShell() {
  if (!offlineSupported()) return false
  const cacheName = CACHE_PREFIX + 'workspace-' + crypto.randomUUID()
  try {
    await ensureOfflineWorker()
    const cache = await caches.open(cacheName)
    const shell = await fetch(WORKSPACE_PATH, { cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(20000) })
    if (!shell.ok || new URL(shell.url).pathname !== WORKSPACE_PATH || !shell.headers.get('content-type')?.includes('text/html')) throw new Error('shell')
    const html = await shell.text()
    const urls = new Set()
    const add = raw => { const url = new URL(raw, location.origin); if (isAsset(url)) urls.add(url.href) }
    new DOMParser().parseFromString(html, 'text/html').querySelectorAll('script[src],link[rel="stylesheet"][href],link[as="font"][href]').forEach(el => add(el.getAttribute('src') || el.getAttribute('href')))
    performance.getEntriesByType('resource').forEach(entry => add(entry.name))
    for (const url of urls) {
      const asset = await offlineAsset(url, cache)
      const response = asset.response || await fetch(url, { cache: 'reload', signal: AbortSignal.timeout(20000) })
      if (!response.ok || response.redirected || response.headers.get('content-type')?.includes('text/html')) throw new Error('asset')
      if (new URL(url).pathname.endsWith('.css')) {
        const css = await response.clone().text()
        for (const match of css.matchAll(/url\(\s*["']?([^\s"')]+)["']?\s*\)/g)) {
          if (!match[1].startsWith('data:')) {
            const dependency = new URL(match[1], url)
            if (isAsset(dependency)) urls.add(dependency.href)
          }
        }
      }
      if (!asset.response) await asset.cache.put(url, response)
    }
    await cache.put(WORKSPACE_PATH, new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }))
    const previous = localStorage.getItem(WORKSPACE_CACHE_KEY)
    localStorage.setItem(WORKSPACE_CACHE_KEY, cacheName)
    if (previous && previous !== cacheName) await caches.delete(previous).catch(() => {})
    return true
  } catch {
    await caches.delete(cacheName).catch(() => {})
    return false
  }
}

export { editorHref }
