// useHubPrefs: העדפות בחשבון עם localStorage כגיבוי — החשבון קובע כשיש רשומה, מעבר חד-פעמי של העדפות מקומיות, שמירה בדחייה עם rev,
// התנגשות (409) עם rebase של שינויים מקומיים, וכשל רשת שלא שובר דבר.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { defaultPrefs, parsePrefs, prefsKey } from '@/lib/devhub/hub/views'
import { useHubPrefs } from './useHubPrefs'

const reply = (status, json) => Promise.resolve({ status, json: async () => json })
let calls
const mockFetch = (handler) => {
  calls = []
  vi.stubGlobal('fetch', vi.fn((url, init = {}) => { calls.push({ method: init.method, body: init.body ? JSON.parse(init.body) : null }); return handler(init.method, init.body ? JSON.parse(init.body) : null) }))
}
const key = prefsKey('u1')

beforeEach(() => { window.localStorage.clear() })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('useHubPrefs', () => {
  test('יש רשומה בחשבון: היא קובעת, ועוברת ל-localStorage', async () => {
    window.localStorage.setItem(key, JSON.stringify({ density: 'expanded' }))
    mockFetch(() => reply(200, { ok: true, prefs: { density: 'dense', favorites: ['otzaria'], home: 'issues' }, rev: 3 }))
    const { result } = renderHook(() => useHubPrefs('u1'))
    await waitFor(() => expect(result.current.settled).toBe(true))
    expect(result.current.prefs.favorites).toEqual(['otzaria'])
    expect(result.current.prefs.density).toBe('dense')
    expect(result.current.sync).toBe('synced')
    expect(parsePrefs(window.localStorage.getItem(key)).home).toBe('issues')
    expect(calls.map((c) => c.method)).toEqual(['GET'])
  })

  test('אין רשומה בחשבון אבל יש העדפות מקומיות: מועלות פעם אחת עם rev 0', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    window.localStorage.setItem(key, JSON.stringify({ density: 'expanded', favorites: ['otzaria'] }))
    mockFetch((method) => (method === 'GET' ? reply(200, { ok: true, prefs: defaultPrefs(), rev: 0 }) : reply(200, { ok: true, prefs: { density: 'expanded', favorites: ['otzaria'] }, rev: 1 })))
    const { result } = renderHook(() => useHubPrefs('u1'))
    await waitFor(() => expect(result.current.settled).toBe(true))
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    const put = calls.find((c) => c.method === 'PUT')
    expect(put.body.rev).toBe(0)
    expect(put.body.prefs.favorites).toEqual(['otzaria'])
    await waitFor(() => expect(result.current.sync).toBe('synced'))
  })

  test('שינוי נשמר מיד מקומית, וב-PUT אחד בדחייה עם ה-rev הנוכחי', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mockFetch((method, body) => (method === 'GET' ? reply(200, { ok: true, prefs: defaultPrefs(), rev: 4 }) : reply(200, { ok: true, prefs: body.prefs, rev: 5 })))
    const { result } = renderHook(() => useHubPrefs('u1'))
    await waitFor(() => expect(result.current.settled).toBe(true))
    act(() => { result.current.update((p) => ({ ...p, density: 'expanded' })) })
    act(() => { result.current.update((p) => ({ ...p, favorites: ['a'] })) })
    expect(parsePrefs(window.localStorage.getItem(key)).favorites).toEqual(['a'])
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(0)
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    const puts = calls.filter((c) => c.method === 'PUT')
    expect(puts).toHaveLength(1)
    expect(puts[0].body.rev).toBe(4)
    expect(puts[0].body.prefs).toMatchObject({ density: 'expanded', favorites: ['a'] })
    await waitFor(() => expect(result.current.sync).toBe('synced'))
  })

  test('409 ממכשיר אחר: מאמצים את החשבון ומריצים מחדש את השינוי המקומי, ושולחים שוב עם ה-rev החדש', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let puts = 0
    mockFetch((method, body) => {
      if (method === 'GET') return reply(200, { ok: true, prefs: defaultPrefs(), rev: 1 })
      puts += 1
      if (puts === 1) return reply(409, { ok: false, error: 'conflict', prefs: { ...defaultPrefs(), favorites: ['from-phone'] }, rev: 2 })
      return reply(200, { ok: true, prefs: body.prefs, rev: 3 })
    })
    const { result } = renderHook(() => useHubPrefs('u1'))
    await waitFor(() => expect(result.current.settled).toBe(true))
    act(() => { result.current.update((p) => ({ ...p, density: 'expanded' })) })
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    await waitFor(() => expect(result.current.sync).toBe('synced'))
    const sent = calls.filter((c) => c.method === 'PUT')
    expect(sent.map((c) => c.body.rev)).toEqual([1, 2])
    expect(sent[1].body.prefs).toMatchObject({ density: 'expanded', favorites: ['from-phone'] })
    expect(result.current.prefs).toMatchObject({ density: 'expanded', favorites: ['from-phone'] })
  })

  test('כשל רשת: נשארים עם localStorage, sync = offline, והשינויים לא אובדים', async () => {
    window.localStorage.setItem(key, JSON.stringify({ favorites: ['local'] }))
    mockFetch(() => Promise.reject(new Error('offline')))
    const { result } = renderHook(() => useHubPrefs('u1'))
    await waitFor(() => expect(result.current.settled).toBe(true))
    expect(result.current.sync).toBe('offline')
    expect(result.current.prefs.favorites).toEqual(['local'])
    act(() => { result.current.update((p) => ({ ...p, favorites: ['local', 'more'] })) })
    expect(parsePrefs(window.localStorage.getItem(key)).favorites).toEqual(['local', 'more'])
    expect(calls.map((c) => c.method)).toEqual(['GET'])
  })

  test('בלי משתמש: אין קריאות לשרת', async () => {
    mockFetch(() => reply(200, { ok: true }))
    const { result } = renderHook(() => useHubPrefs(null))
    await waitFor(() => expect(result.current.settled).toBe(true))
    expect(calls).toHaveLength(0)
  })
  test('edits before the first GET completes are saved even without an existing local record', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let finishGet
    mockFetch((method, body) => method === 'GET'
      ? new Promise((resolve) => { finishGet = resolve })
      : reply(200, { ok: true, prefs: body.prefs, rev: 1 }))
    const { result } = renderHook(() => useHubPrefs('u1'))
    act(() => { result.current.update((p) => ({ ...p, favorites: ['new'] })) })
    await act(async () => { finishGet(await reply(200, { ok: true, prefs: defaultPrefs(), rev: 0 })) })
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(calls.filter((c) => c.method === 'PUT').map((c) => c.body.prefs.favorites)).toEqual([['new']])
  })

  test('switching accounts discards the previous account queue and resets synchronization readiness', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let gets = 0
    let finishSecondGet
    mockFetch((method) => {
      if (method === 'GET' && ++gets === 1) return reply(200, { ok: true, prefs: defaultPrefs(), rev: 1 })
      if (method === 'GET') return new Promise((resolve) => { finishSecondGet = resolve })
      return reply(200, { ok: true, rev: 2 })
    })
    const { result, rerender } = renderHook(({ id }) => useHubPrefs(id), { initialProps: { id: 'u1' } })
    await waitFor(() => expect(result.current.settled).toBe(true))
    act(() => { result.current.update((p) => ({ ...p, favorites: ['private-first-account'] })) })
    rerender({ id: 'u2' })
    expect(result.current.settled).toBe(false)
    await act(async () => { finishSecondGet(await reply(200, { ok: true, prefs: { ...defaultPrefs(), favorites: ['second'] }, rev: 4 })) })
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(result.current.prefs.favorites).toEqual(['second'])
    expect(parsePrefs(window.localStorage.getItem(prefsKey('u2'))).favorites).toEqual(['second'])
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(0)
  })

  test('a late conflicting PUT from the previous account cannot rebase or write the next account', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let gets = 0
    let finishPut
    mockFetch((method) => {
      if (method === 'GET') return reply(200, { ok: true, prefs: { ...defaultPrefs(), favorites: [++gets === 1 ? 'first' : 'second'] }, rev: gets })
      return new Promise((resolve) => { finishPut = resolve })
    })
    const { result, rerender } = renderHook(({ id }) => useHubPrefs(id), { initialProps: { id: 'u1' } })
    await waitFor(() => expect(result.current.settled).toBe(true))
    act(() => { result.current.update((p) => ({ ...p, density: 'expanded' })) })
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    rerender({ id: 'u2' })
    await waitFor(() => expect(result.current.settled).toBe(true))
    await act(async () => { finishPut(await reply(409, { prefs: { favorites: ['private-first-account'] }, rev: 9 })) })
    expect(result.current.prefs.favorites).toEqual(['second'])
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1)
    expect(parsePrefs(window.localStorage.getItem(prefsKey('u2'))).favorites).toEqual(['second'])
  })

})
