import { beforeEach, afterEach, test, expect, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ prepare: vi.fn(), worker: vi.fn() }))
vi.mock('./prepare', () => ({ CACHE_PREFIX: 'offline-', offlineSupported: () => true, ensureOfflineWorker: mocks.worker, preparePage: mocks.prepare }))
import { prepareWorkspacePage, prepareWorkspaceShell, readWorkspaceSnapshot, saveWorkspaceSnapshot, SNAPSHOT_MAX_PAGES_PER_BOOK } from './workspaceClient'
beforeEach(() => { localStorage.clear(); vi.clearAllMocks() })
afterEach(() => { vi.unstubAllGlobals() })
test('prepares a complete page snapshot with one bounded editor request', async () => {
  const data = { content: 'text', contentVersion: 'v1', thumbnail: '/uploads/1.png', claimedById: 'u' }
  const book = { name: 'book' }
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true, book, data }) })
  vi.stubGlobal('fetch', fetch)
  await prepareWorkspacePage({ user: { id: 'u' }, bookPath: 'a b', pageNumber: 3 })
  expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/book/a%20b/editor?page=3&expectedUserId=u', expect.objectContaining({ signal: expect.any(AbortSignal), cache: 'no-store' }))
  expect(mocks.prepare).toHaveBeenCalledWith(expect.objectContaining({ book, data }))
})
test('workspace shell caches fonts referenced only by stylesheets, including relative URLs', async () => {
  const put = vi.fn()
  vi.stubGlobal('caches', { open: async () => ({ put, match: vi.fn() }), delete: vi.fn() })
  const fetch = vi.fn(async url => {
    if (url === '/library/books/offline-workspace') return { ok: true, url: location.origin + url, headers: new Headers({ 'content-type': 'text/html' }), text: async () => '<head><link rel="stylesheet" href="/_next/static/css/site.css"></head>' }
    const css = { ok: true, headers: new Headers({ 'content-type': 'text/css' }), clone: () => ({ text: async () => 'body{font:url(../media/font.woff2)} .icon{src:url(/fonts/icons.woff2)}' }) }
    return String(url).endsWith('.css') ? css : { ok: true, headers: new Headers({ 'content-type': 'font/woff2' }) }
  })
  vi.stubGlobal('fetch', fetch)
  expect(await prepareWorkspaceShell()).toBe(true)
  expect(put.mock.calls.map(([url]) => url)).toContain(location.origin + '/_next/static/media/font.woff2')
  expect(put.mock.calls.map(([url]) => url)).toContain(location.origin + '/fonts/icons.woff2')
})
test('עותק מרכז העבודה קומפקטי, מוגבל לעמודים לכל ספר וקריא חזרה', () => {
  const pages = Array.from({ length: 1000 }, (_, i) => ({ pageNumber: i + 1, status: i === 999 ? 'in-progress' : 'available', mine: i === 999 }))
  saveWorkspaceSnapshot('u', [{ id: '1', name: 'ספר', path: 'p', personal: true, totalPages: 1000, completedPages: 0, pages }])
  const [book] = readWorkspaceSnapshot('u')
  expect(book.pages).toHaveLength(SNAPSHOT_MAX_PAGES_PER_BOOK)
  expect(book.pages.at(-1)).toEqual({ pageNumber: 1000, status: 'in-progress', mine: true })
  expect(book.pages[0]).toEqual({ pageNumber: 1, status: 'available', mine: false })
})
test('עותק גדול מדי לא נשמר ומוחק עותק ישן במקום להצר את הטיוטות', () => {
  localStorage.setItem('otzaria:offline-book:workspace:u', JSON.stringify({ books: [{ pages: [] }] }))
  const books = Array.from({ length: 500 }, (_, i) => ({ id: String(i), name: 'ספר '.repeat(30), path: 'p' + i, personal: false, totalPages: 1, completedPages: 0, pages: [] }))
  saveWorkspaceSnapshot('u', books)
  expect(localStorage.getItem('otzaria:offline-book:workspace:u')).toBeNull()
})
test('עותק בפורמט הישן נקרא כמות שהוא', () => {
  const old = [{ id: '1', name: 'x', path: 'x', pages: [{ pageNumber: 2, status: 'available', mine: false }] }]
  localStorage.setItem('otzaria:offline-book:workspace:u', JSON.stringify({ books: old }))
  expect(readWorkspaceSnapshot('u')).toEqual(old)
})
