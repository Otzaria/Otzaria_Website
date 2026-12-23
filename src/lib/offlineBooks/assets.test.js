import { test, expect, vi, afterEach } from 'vitest'
import { offlineAsset, STATIC_CACHE } from './assets'
afterEach(() => vi.unstubAllGlobals())
test('bulk page preparation reuses one immutable asset cache across pages, never scans or private shells', async () => {
  const response = { body: 'already downloaded' }
  const match = vi.fn().mockResolvedValue(response)
  const shared = { match }
  const open = vi.fn().mockResolvedValue(shared)
  vi.stubGlobal('caches', { open })
  const first = { put: vi.fn() }, second = { put: vi.fn() }
  for (const cache of [first, second]) {
    expect(await offlineAsset('/_next/static/chunks/hashed.js', cache)).toEqual({ cache: shared, response })
    expect(await offlineAsset('/fonts/icons.abc12345.woff2', cache)).toEqual({ cache: shared, response })
    for (const url of ['/uploads/private-scan.png', '/library/books/private/1', '/fonts/mutable.woff2']) {
      expect(await offlineAsset(url, cache)).toEqual({ cache, response: null })
    }
    expect(cache.put).not.toHaveBeenCalled()
  }
  expect(open).toHaveBeenCalledTimes(4)
  expect(open).toHaveBeenCalledWith(STATIC_CACHE)
})
