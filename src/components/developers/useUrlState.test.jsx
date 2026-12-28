// useUrlState: מסנן שמתנהג כמו useState אבל נשמר בכתובת — נקרא בטעינה, נכתב במקום (בלי ניווט ובלי היסטוריה), ברירת המחדל לא נכתבת, וערך לא תקין מתעלמים ממנו.
import { afterEach, describe, expect, test, vi } from 'vitest'
import { act, render, renderHook, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useUrlState } from './useUrlState'

const nav = vi.hoisted(() => ({ params: null }))
vi.mock('next/navigation', () => ({ useSearchParams: () => nav.params }))

afterEach(() => { nav.params = null; window.history.replaceState(null, '', '/') })

describe('useUrlState', () => {
  test('בלי פרמטר בכתובת — ברירת המחדל', () => {
    const { result } = renderHook(() => useUrlState('q', ''))
    expect(result.current[0]).toBe('')
  })

  test('הערך ההתחלתי נקרא מהכתובת (גם בלי הקשר ראוטר, מ-window)', () => {
    window.history.replaceState(null, '', '/x?q=%D7%A9%D7%9C%D7%95%D7%9D&repo=otzaria')
    const q = renderHook(() => useUrlState('q', ''))
    const repo = renderHook(() => useUrlState('repo', null))
    expect(q.result.current[0]).toBe('שלום')
    expect(repo.result.current[0]).toBe('otzaria')
  })

  test('מתוך useSearchParams של Next כשיש (תואם ל-SSR)', () => {
    nav.params = new URLSearchParams('sort=old')
    const { result } = renderHook(() => useUrlState('sort', 'new', { allowed: ['new', 'old'] }))
    expect(result.current[0]).toBe('old')
  })

  test('שינוי נכתב לכתובת במקום (replaceState, בלי הוספה להיסטוריה), וחזרה לברירת המחדל מוחקת את הפרמטר', () => {
    window.history.replaceState(null, '', '/library/developers/repos')
    const before = window.history.length
    const spy = vi.spyOn(window.history, 'replaceState')
    const { result } = renderHook(() => useUrlState('area', null))
    act(() => result.current[1]('חיפוש'))
    expect(result.current[0]).toBe('חיפוש')
    expect(window.location.pathname).toBe('/library/developers/repos')
    expect(new URLSearchParams(window.location.search).get('area')).toBe('חיפוש')
    act(() => result.current[1](null))
    expect(window.location.search).toBe('')
    expect(window.history.length).toBe(before)
    expect(spy).toHaveBeenCalledTimes(2)
    spy.mockRestore()
  })

  test('לא נוגע בפרמטרים אחרים ובקטע (hash), ולא כותב כשהכתובת לא השתנתה', () => {
    window.history.replaceState(null, '', '/p?keep=1#section')
    const spy = vi.spyOn(window.history, 'replaceState')
    const { result } = renderHook(() => useUrlState('q', ''))
    act(() => result.current[1]('')) // כבר ברירת מחדל
    expect(spy).not.toHaveBeenCalled()
    act(() => result.current[1]('abc'))
    expect(window.location.search).toBe('?keep=1&q=abc')
    expect(window.location.hash).toBe('#section')
    spy.mockRestore()
  })

  test('מתג בוליאני: 1 בכתובת, ונמחק כשכבוי', () => {
    window.history.replaceState(null, '', '/p?newcomer=1')
    const { result } = renderHook(() => useUrlState('newcomer', false))
    expect(result.current[0]).toBe(true)
    act(() => result.current[1]((v) => !v))
    expect(result.current[0]).toBe(false)
    expect(window.location.search).toBe('')
    act(() => result.current[1](true))
    expect(window.location.search).toBe('?newcomer=1')
  })

  test('ערך שלא ברשימת allowed, או ארוך מדי, או מתג עם ערך לא תקין — מתעלמים וחוזרים לברירת המחדל', () => {
    window.history.replaceState(null, '', `/p?sort=evil&q=${'x'.repeat(300)}&newcomer=yes`)
    expect(renderHook(() => useUrlState('sort', 'new', { allowed: ['new', 'old'] })).result.current[0]).toBe('new')
    expect(renderHook(() => useUrlState('q', '')).result.current[0]).toBe('')
    expect(renderHook(() => useUrlState('newcomer', false)).result.current[0]).toBe(false)
  })

  test('רכיב אמיתי: הקלדה בשדה משתקפת בכתובת, ורינדור חוזר מהכתובת משחזר את הערך', async () => {
    const user = userEvent.setup()
    function Box() {
      const [q, setQ] = useUrlState('q', '')
      return <input aria-label="חיפוש" value={q} onChange={(e) => setQ(e.target.value)} />
    }
    const first = render(<Box />)
    await user.type(screen.getByLabelText('חיפוש'), 'ab')
    expect(window.location.search).toBe('?q=ab')
    first.unmount()
    render(<Box />)
    expect(screen.getByLabelText('חיפוש')).toHaveValue('ab')
  })
})
