import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MODEL_STORAGE_KEY, resetModelsCache, resolveModel, useModels } from './useModels'

const MODELS = [
  { id: 'sonnet', label: 'Claude Sonnet', description: 'מהיר' },
  { id: 'opus', label: 'Claude Opus', description: 'חזק' },
]

function mockFetch(response) {
  const fn = vi.fn(async () => response)
  vi.stubGlobal('fetch', fn)
  return fn
}
const ok = (body) => ({ ok: true, status: 200, json: async () => body })

describe('resolveModel', () => {
  it('שמור שעדיין קיים → ברירת מחדל → הראשון', () => {
    expect(resolveModel(MODELS, 'sonnet', 'opus')).toBe('opus')
    expect(resolveModel(MODELS, 'sonnet', 'old')).toBe('sonnet')
    expect(resolveModel(MODELS, 'gone', null)).toBe('sonnet')
    expect(resolveModel([], 'x', null)).toBe('x')
    expect(resolveModel([], null, null)).toBe(null)
  })
})

describe('useModels', () => {
  beforeEach(() => {
    resetModelsCache()
    window.localStorage.clear()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('טוען את הרשימה, וברירת המחדל נבחרת', async () => {
    const fetchFn = mockFetch(ok({ models: MODELS, defaultModel: 'sonnet' }))
    const { result } = renderHook(() => useModels())
    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(fetchFn).toHaveBeenCalledWith('/api/ai/models', expect.anything())
    expect(result.current.models).toEqual(MODELS)
    expect(result.current.defaultModel).toBe('sonnet')
    expect(result.current.model).toBe('sonnet')
  })

  it('בקשה אחת לכמה רכיבים', async () => {
    const fetchFn = mockFetch(ok({ models: MODELS, defaultModel: 'sonnet' }))
    const a = renderHook(() => useModels())
    const b = renderHook(() => useModels())
    await waitFor(() => expect(a.result.current.loading).toBe(false))
    await waitFor(() => expect(b.result.current.loading).toBe(false))
    expect(fetchFn).toHaveBeenCalledTimes(1)
    // בחירה בבורר חייבת לחול גם על "נסה שוב" ועריכה ברכיב המסך, בלי עוד קריאת API.
    act(() => a.result.current.setModel('opus'))
    expect(a.result.current.model).toBe('opus')
    expect(b.result.current.model).toBe('opus')
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it('זוכר את הבחירה, ומתעלם ממודל שמור שכבר לא קיים', async () => {
    mockFetch(ok({ models: MODELS, defaultModel: 'sonnet' }))
    window.localStorage.setItem(MODEL_STORAGE_KEY, 'opus')
    const { result } = renderHook(() => useModels())
    await waitFor(() => expect(result.current.model).toBe('opus'))
    act(() => result.current.setModel('sonnet'))
    expect(result.current.model).toBe('sonnet')
    expect(window.localStorage.getItem(MODEL_STORAGE_KEY)).toBe('sonnet')

    resetModelsCache()
    window.localStorage.setItem(MODEL_STORAGE_KEY, 'retired')
    const second = renderHook(() => useModels())
    await waitFor(() => expect(second.result.current.loading).toBe(false))
    expect(second.result.current.model).toBe('sonnet')
  })

  it('שגיאה — הודעה, והניסיון הבא מבקש שוב', async () => {
    const fetchFn = mockFetch({ ok: false, status: 500, json: async () => ({}) })
    const { result } = renderHook(() => useModels())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.error).toBe('טעינת רשימת המודלים נכשלה')
    expect(result.current.model).toBe(null)
    renderHook(() => useModels())
    await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(2))
  })
})
