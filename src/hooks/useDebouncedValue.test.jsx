import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import useDebouncedValue from './useDebouncedValue'

describe('useDebouncedValue', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  test('מחזיר מיד את הערך ההתחלתי', () => {
    const { result } = renderHook(() => useDebouncedValue('א', 500))
    expect(result.current).toBe('א')
  })

  test('מתעדכן רק אחרי שהערך לא השתנה במשך ההשהיה', () => {
    const { result, rerender } = renderHook(({ value }) => useDebouncedValue(value, 500), { initialProps: { value: 'א' } })
    rerender({ value: 'אב' })
    act(() => { vi.advanceTimersByTime(300) })
    rerender({ value: 'אבג' })
    act(() => { vi.advanceTimersByTime(300) })
    // 600ms מאז השינוי הראשון, אבל רק 300ms מאז האחרון
    expect(result.current).toBe('א')
    act(() => { vi.advanceTimersByTime(200) })
    expect(result.current).toBe('אבג')
  })

  test('לא מעדכן אחרי unmount', () => {
    const { rerender, unmount } = renderHook(({ value }) => useDebouncedValue(value, 500), { initialProps: { value: 'א' } })
    rerender({ value: 'ב' })
    unmount()
    expect(() => act(() => { vi.advanceTimersByTime(1000) })).not.toThrow()
  })
})
