// חיבור מחדש של עותק מקומי (localFallback) מול ה-SessionProvider האמיתי של next-auth — בלי mock,
// כדי שהבדיקה תיכשל אם התנהגות הספרייה תשתנה בשדרוג. רק fetch מדומה.
// הבאג שתועד: בכל חזרה לחלון נקרא update(), שהעביר את status ל-'loading' ובחזרה; עמוד העורך
// טען את עצמו מחדש ("טוען...") ופתח שוב את חלון ההנחיות. ובלי סשן בשרת update() לא עשה כלום.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { SessionProvider } from 'next-auth/react'
import { useRequireAuth } from './useRequireAuth'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/library/books/book/3' }))

const serverSession = { user: { id: 'u', _id: 'u', name: 'משתמש', role: 'user' }, expires: '2099-01-01T00:00:00.000Z' }
const fallback = { user: { id: 'u', name: 'משתמש', role: 'user' }, offline: true }
let current

beforeEach(() => {
  current = serverSession
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
  vi.stubGlobal('fetch', vi.fn(async url => {
    if (String(url).includes('/api/auth/csrf')) return new Response(JSON.stringify({ csrfToken: 't' }))
    if (String(url).includes('/api/auth/session')) return new Response(JSON.stringify(current ?? {}))
    throw new TypeError(`unmocked ${url}`)
  }))
})
afterEach(() => { vi.unstubAllGlobals(); delete navigator.onLine })

function renderAuth() {
  const statuses = []
  const view = renderHook(() => {
    const value = useRequireAuth({ localFallback: fallback })
    statuses.push(value.status)
    return value
  }, { wrapper: ({ children }) => <SessionProvider refetchOnWindowFocus={false}>{children}</SessionProvider> })
  return { ...view, statuses }
}
const sessionCalls = () => fetch.mock.calls.filter(([url]) => String(url).includes('/api/auth/session'))

test('returning to the window with a live server session neither refetches nor passes through loading', async () => {
  const { result, statuses } = renderAuth()
  await waitFor(() => expect(result.current.session).toMatchObject({ user: { _id: 'u' } }))
  const calls = sessionCalls().length
  statuses.length = 0
  await act(async () => { window.dispatchEvent(new Event('focus')); await new Promise(r => setTimeout(r, 20)) })
  expect(statuses).not.toContain('loading')
  expect(sessionCalls()).toHaveLength(calls)
  expect(result.current.status).toBe('authenticated')
})

test('while working on the local copy, returning to the window reconnects to the server silently', async () => {
  current = null
  const { result, statuses } = renderAuth()
  await waitFor(() => expect(sessionCalls().length).toBeGreaterThan(0))
  await waitFor(() => expect(result.current.session).toBe(fallback))
  current = serverSession
  statuses.length = 0
  await act(async () => { window.dispatchEvent(new Event('focus')) })
  await waitFor(() => expect(result.current.session).toMatchObject({ user: { _id: 'u' } }))
  expect(result.current.session.offline).toBeUndefined()
  expect(statuses).not.toContain('loading')
  expect(fetch.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false)
})

test('no reconnect attempt while the device reports being offline', async () => {
  current = null
  const { result } = renderAuth()
  await waitFor(() => expect(result.current.session).toBe(fallback))
  const calls = sessionCalls().length
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
  await act(async () => { window.dispatchEvent(new Event('focus')); await new Promise(r => setTimeout(r, 20)) })
  expect(sessionCalls()).toHaveLength(calls)
  expect(result.current.session).toBe(fallback)
})
