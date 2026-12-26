// PreferredHome: מסך פתיחה אישי — מעביר פעם אחת בחיבור, רק לנתיב מרשימה סגורה, ולא כשהמסך הוא דף הבית.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { render, waitFor } from '@testing-library/react'
import { prefsKey } from '@/lib/devhub/hub/views'
import PreferredHome, { HOME_APPLIED_KEY } from './PreferredHome'

const nav = vi.hoisted(() => ({ replace: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => nav }))

beforeEach(() => {
  nav.replace.mockClear(); window.localStorage.clear(); window.sessionStorage.clear()
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))))
})
afterEach(() => vi.unstubAllGlobals())

describe('PreferredHome', () => {
  test('home=issues: מעביר ל"כל האיסויים" פעם אחת בלבד בחיבור', async () => {
    window.localStorage.setItem(prefsKey('u1'), JSON.stringify({ home: 'issues' }))
    const first = render(<PreferredHome userId="u1" />)
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/library/developers/issues'))
    first.unmount()
    render(<PreferredHome userId="u1" />)
    await new Promise((r) => setTimeout(r, 50))
    expect(nav.replace).toHaveBeenCalledTimes(1)
    expect(window.sessionStorage.getItem(HOME_APPLIED_KEY)).toBe('1')
  })

  test('home=hub (ברירת מחדל) או ערך זר: לא מעביר; ערך זר לא מוביל לנתיב חיצוני', async () => {
    render(<PreferredHome userId="u1" />)
    window.localStorage.setItem(prefsKey('u2'), JSON.stringify({ home: 'https://evil.example' }))
    render(<PreferredHome userId="u2" />)
    await new Promise((r) => setTimeout(r, 50))
    expect(nav.replace).not.toHaveBeenCalled()
  })
})
