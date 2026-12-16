import { beforeEach, afterEach, test, expect, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ prepare: vi.fn(), worker: vi.fn() }))
vi.mock('./prepare', () => ({ CACHE_PREFIX: 'offline-', offlineSupported: () => true, ensureOfflineWorker: mocks.worker, preparePage: mocks.prepare }))
import { prepareWorkspacePage, prepareWorkspaceShell } from './workspaceClient'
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
