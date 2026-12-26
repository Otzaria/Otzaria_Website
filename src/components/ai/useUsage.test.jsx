import { describe, it, expect, vi, afterEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { useUsage } from './useUsage'

const QUOTA = { session: { percent: 10 }, week: { percent: 20 }, blocked: false, exceeded: null, message: null }

afterEach(() => vi.unstubAllGlobals())

function mockFetch(impl) {
  const fn = vi.fn(impl)
  vi.stubGlobal('fetch', fn)
  return fn
}

describe('useUsage', () => {
  it('טוען בהצלחה עם no-store', async () => {
    const fetchMock = mockFetch(async () => ({ ok: true, json: async () => ({ quota: QUOTA }) }))
    const { result } = renderHook(() => useUsage())
    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.quota).toEqual(QUOTA)
    expect(result.current.error).toBeNull()
    expect(fetchMock.mock.calls[0][0]).toBe('/api/ai/usage')
    expect(fetchMock.mock.calls[0][1].cache).toBe('no-store')
  })

  it('שגיאה מהשרת — מציג את שדה error', async () => {
    mockFetch(async () => ({ ok: false, json: async () => ({ error: 'אין הרשאה' }) }))
    const { result } = renderHook(() => useUsage())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.error).toBe('אין הרשאה')
    expect(result.current.quota).toBeNull()
  })

  it('כשל רשת — הודעת ברירת מחדל', async () => {
    mockFetch(async () => { throw new Error('net') })
    const { result } = renderHook(() => useUsage())
    await waitFor(() => expect(result.current.error).toBe('לא הצלחנו לטעון את נתוני השימוש'))
  })

  it('refresh טוען שוב', async () => {
    const fetchMock = mockFetch(async () => ({ ok: true, json: async () => ({ quota: QUOTA }) }))
    const { result } = renderHook(() => useUsage())
    await waitFor(() => expect(result.current.loading).toBe(false))
    act(() => result.current.refresh())
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
  })

  it('enabled=false — לא טוען', () => {
    const fetchMock = mockFetch(async () => ({ ok: true, json: async () => ({ quota: QUOTA }) }))
    const { result } = renderHook(() => useUsage({ enabled: false }))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(result.current.loading).toBe(false)
  })

  it('מבטל בקשה בניתוק', async () => {
    let signal
    mockFetch((url, opts) => {
      signal = opts.signal
      return new Promise(() => {})
    })
    const { unmount } = renderHook(() => useUsage())
    unmount()
    expect(signal.aborted).toBe(true)
  })
})
