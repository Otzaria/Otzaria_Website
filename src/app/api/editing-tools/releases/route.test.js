// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { load, cached } = vi.hoisted(() => ({
  load: vi.fn(),
  // בלי מטמון בין הטסטים: כל טסט בודק בקשה טרייה
  cached: vi.fn((_key, _ttl, produce) => produce()),
}))
vi.mock('@/lib/editingToolReleases', () => ({ getEditingToolReleases: load, EDITING_TOOLS: { a: {}, b: {} } }))
vi.mock('@/lib/api-cache', () => ({ cached }))

import { GET } from './route'

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks(); load.mockReset(); cached.mockClear() })

it('returns the tool releases with a public cache policy', async () => {
  load.mockResolvedValue({ dictaEditor: { version: '3.7.2' }, linkNotes: { version: '20' } })
  const response = await GET()
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('public, max-age=300, stale-while-revalidate=1200')
  expect(await response.json()).toEqual({ tools: { dictaEditor: { version: '3.7.2' }, linkNotes: { version: '20' } } })
})

it('caches every tool separately in the process cache', async () => {
  load.mockImplementation(async (_tools, { cache }) => ({ dictaEditor: await cache('dictaEditor', async () => ({ version: '1' })) }))
  await GET()
  expect(cached).toHaveBeenCalledWith('editing-tools-release:dictaEditor', 15 * 60_000, expect.any(Function))
})

it('does not let browsers or the CDN keep a partial answer', async () => {
  load.mockResolvedValue({ dictaEditor: null, linkNotes: { version: '20' } })
  const response = await GET()
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
})

it('returns 502 without caching headers when GitHub is unavailable', async () => {
  load.mockRejectedValue(new Error('Failed to load release info for every editing tool'))
  const response = await GET()
  expect(response.status).toBe(502)
  expect(response.headers.get('Cache-Control')).toBeNull()
  expect(await response.json()).toEqual({ error: 'Failed to fetch releases' })
})
