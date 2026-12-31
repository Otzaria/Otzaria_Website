import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDraft } from './useDraft'

describe('useDraft', () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('משחזר טיוטה שמורה בטעינה', () => {
    window.localStorage.setItem('ai-chat:draft:new', 'שלום')
    const { result } = renderHook(() => useDraft('ai-chat:draft:new'))
    expect(result.current[0]).toBe('שלום')
  })

  it('שומר אחרי הפסקה בהקלדה, ולא לפני', () => {
    const { result } = renderHook(() => useDraft('k'))
    act(() => result.current[1]('טקסט'))
    expect(result.current[0]).toBe('טקסט')
    expect(window.localStorage.getItem('k')).toBe(null)
    act(() => vi.advanceTimersByTime(400))
    expect(window.localStorage.getItem('k')).toBe('טקסט')
  })

  it('טקסט ריק מוחק את הרשומה', () => {
    window.localStorage.setItem('k', 'ישן')
    const { result } = renderHook(() => useDraft('k'))
    act(() => result.current[1]('   '))
    act(() => vi.advanceTimersByTime(400))
    expect(window.localStorage.getItem('k')).toBe(null)
  })

  it('clear מוחק מיד ומבטל שמירה ממתינה', () => {
    window.localStorage.setItem('k', 'ישן')
    const { result } = renderHook(() => useDraft('k'))
    act(() => result.current[1]('חדש'))
    act(() => result.current[2]())
    expect(result.current[0]).toBe('')
    expect(window.localStorage.getItem('k')).toBe(null)
    act(() => vi.advanceTimersByTime(1000))
    expect(window.localStorage.getItem('k')).toBe(null)
  })

  it('clear עם מפתח קודם — מוחק אותו ולא נוגע בטיוטה הנוכחית', () => {
    window.localStorage.setItem('b', 'טיוטה ב')
    const { result, rerender } = renderHook(({ k }) => useDraft(k), { initialProps: { k: 'a' } })
    act(() => result.current[1]('נשלח'))
    rerender({ k: 'b' })
    expect(window.localStorage.getItem('a')).toBe('נשלח')
    act(() => result.current[2]('a'))
    expect(window.localStorage.getItem('a')).toBe(null)
    expect(window.localStorage.getItem('b')).toBe('טיוטה ב')
    expect(result.current[0]).toBe('טיוטה ב')
  })

  it('שומר בפירוק הרכיב וב-pagehide', () => {
    const { result, unmount } = renderHook(() => useDraft('k'))
    act(() => result.current[1]('א'))
    act(() => window.dispatchEvent(new Event('pagehide')))
    expect(window.localStorage.getItem('k')).toBe('א')
    act(() => result.current[1]('אב'))
    unmount()
    expect(window.localStorage.getItem('k')).toBe('אב')
  })

  it('בהחלפת מפתח: שומר את הקודם וטוען את החדש', () => {
    window.localStorage.setItem('b', 'טיוטה ב')
    const { result, rerender } = renderHook(({ k }) => useDraft(k), { initialProps: { k: 'a' } })
    act(() => result.current[1]('טיוטה א'))
    rerender({ k: 'b' })
    expect(result.current[0]).toBe('טיוטה ב')
    expect(window.localStorage.getItem('a')).toBe('טיוטה א')
    act(() => vi.advanceTimersByTime(1000))
    expect(window.localStorage.getItem('b')).toBe('טיוטה ב')
  })

  it('לא קורס כש-localStorage זורק', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    const { result } = renderHook(() => useDraft('k'))
    expect(result.current[0]).toBe('')
    act(() => result.current[1]('x'))
    expect(() => act(() => vi.advanceTimersByTime(400))).not.toThrow()
    expect(result.current[0]).toBe('x')
  })
})
