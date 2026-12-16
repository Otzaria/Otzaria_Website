import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { apiGet } from '@/lib/api-utils'
import { useUnreadAdminMessages } from './useUnreadAdminMessages'

vi.mock('@/lib/api-utils', () => ({ apiGet: vi.fn() }))
const admin = id => ({ id, role: 'admin' })
const flush = () => act(async () => { await Promise.resolve() })

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  apiGet.mockReset().mockResolvedValue({ success: true, count: 3 })
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

test('switching administrators clears the displayed count and ignores obsolete responses', async () => {
  let resolveOld
  apiGet.mockResolvedValueOnce({ success: true, count: 7 })
  const { result, rerender } = renderHook(({ user }) => useUnreadAdminMessages(user), { initialProps: { user: admin('a') } })
  await flush()
  expect(result.current).toBe(7)
  apiGet.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve }))
  act(() => vi.advanceTimersByTime(60000))
  let resolveNew
  apiGet.mockImplementationOnce(() => new Promise(resolve => { resolveNew = resolve }))
  rerender({ user: admin('b') })
  expect(result.current).toBe(0)
  await act(async () => { resolveNew({ success: true, count: 2 }) })
  expect(result.current).toBe(2)
  await act(async () => { resolveOld({ success: true, count: 99 }) })
  expect(result.current).toBe(2)
})

test('session refresh keeps one poller; unmount removes it', async () => {
  const { rerender, unmount } = renderHook(({ user }) => useUnreadAdminMessages(user), { initialProps: { user: admin('a') } })
  await flush()
  rerender({ user: { ...admin('a') } })
  expect(apiGet).toHaveBeenCalledTimes(1)
  act(() => vi.advanceTimersByTime(60000))
  await flush()
  expect(apiGet).toHaveBeenCalledTimes(2)
  unmount()
  act(() => { vi.advanceTimersByTime(60000); document.dispatchEvent(new Event('visibilitychange')) })
  expect(apiGet).toHaveBeenCalledTimes(2)
})

test('hidden mounts wait for visibility, and repeated visibility events do not overlap requests', async () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  let resolve
  apiGet.mockImplementationOnce(() => new Promise(done => { resolve = done }))
  const { result } = renderHook(() => useUnreadAdminMessages(admin('a')))
  act(() => vi.advanceTimersByTime(60000))
  expect(apiGet).not.toHaveBeenCalled()
  hidden.mockReturnValue(false)
  act(() => { document.dispatchEvent(new Event('visibilitychange')); document.dispatchEvent(new Event('visibilitychange')) })
  expect(apiGet).toHaveBeenCalledTimes(1)
  await act(async () => { resolve({ success: true, count: 4 }) })
  expect(result.current).toBe(4)
})

test('guests and ordinary users never poll and cannot display a former admin count', async () => {
  const { result, rerender } = renderHook(({ user }) => useUnreadAdminMessages(user), { initialProps: { user: admin('a') } })
  await flush()
  rerender({ user: { id: 'b', role: 'user' } })
  expect(result.current).toBe(0)
  rerender({ user: undefined })
  act(() => vi.advanceTimersByTime(60000))
  expect(apiGet).toHaveBeenCalledTimes(1)
})
