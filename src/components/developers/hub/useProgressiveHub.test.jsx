// טעינה מדורגת בלקוח (useProgressiveHub): שלב ראשון מהשרת, המשכים ברקע, ביטול בקשות שהתיישנו, כשל — חלקי עם הסבר.
import { describe, expect, test, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { makeIssue } from '@/lib/devhub/hub/testing/fixtures'
import { useProgressiveHub } from './useProgressiveHub'

const items = (repo, from, to) => Array.from({ length: to - from + 1 }, (_, i) => makeIssue({ repo, number: from + i }))
const base = (over = {}) => ({
  items: [...items('big', 1, 30), ...items('small', 1, 3)],
  repos: [{ repo: 'big', ok: true, count: 30, truncated: false }, { repo: 'small', ok: true, count: 3, truncated: false }],
  continuation: [{ repo: 'big', cursor: 'c30', pages: 1 }], totals: { big: 100, small: 3 }, ciRepos: [], ciDegraded: false, capped: false, ...over,
})
const LIMITS = { maxPages: 15, maxItems: 8000 }
const params = (over = {}) => ({ kind: 'issues', serverState: { state: 'open', includeArchived: false }, base: base(), version: 'v1', limits: LIMITS, enabled: true, ...over })
const ok = (data) => ({ ok: true, json: async () => ({ ok: true, data }) })

describe('useProgressiveHub', () => {
  test('מתחיל חלקי ("עדיין נטענים"), ממשיך ברקע עד שהרשימה שלמה', async () => {
    const fetchMore = vi.fn(async () => ok({ items: items('big', 31, 100), repos: [{ repo: 'big', ok: true, count: 70, truncated: false }], continuation: null, totals: { big: 100 }, ci: null }))
    const { result } = renderHook(() => useProgressiveHub({ ...params(), fetchImpl: fetchMore }))
    expect(result.current.partial).toBe(true)
    expect(result.current.loading).toBe(true)
    expect(result.current.total).toBe(33)
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.partial).toBe(false)
    expect(result.current.total).toBe(103)
    expect(fetchMore).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMore.mock.calls[0]
    expect(url).toBe('/api/developers/hub/more')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ kind: 'issues', state: 'open', includeArchived: false, continuation: [{ repo: 'big', cursor: 'c30', pages: 1 }], ciRepos: [], loaded: 33 })
  })

  test('כמה סבבים: מצב CI למאגרים שנמסרו ב-ciRepos נשלח עם ההמשך הראשון, ו-ciRepos חדשים משלב מאוחר — בבקשה נפרדת בלי continuation', async () => {
    const linked = makeIssue({ repo: 'small', number: 9, linkedPrs: [{ key: 'small#50', state: 'open', merged: false, draft: false, ci: 'unknown' }] })
    const later = makeIssue({ repo: 'big', number: 61, linkedPrs: [{ key: 'extra#7', state: 'open', merged: false, draft: false, ci: 'unknown' }] })
    const responses = [
      ok({ items: items('big', 31, 60), repos: [{ repo: 'big', ok: true, count: 30, truncated: false }], continuation: [{ repo: 'big', cursor: 'c60', pages: 2 }], totals: { big: 100 }, ciRepos: [], ci: { prs: [{ key: 'small#50', ci: 'failing', draft: false }], degraded: false, repos: ['small'] } }),
      ok({ items: [later, ...items('big', 62, 100)], repos: [{ repo: 'big', ok: true, count: 40, truncated: false }], continuation: null, totals: { big: 100 }, ciRepos: ['extra'], ci: null }),
      ok({ items: [], repos: [], continuation: null, totals: {}, ciRepos: [], ci: { prs: [{ key: 'extra#7', ci: 'passing', draft: false }], degraded: false, repos: ['extra'] } }),
    ]
    const fetchMore = vi.fn(async () => responses.shift())
    const { result } = renderHook(() => useProgressiveHub({ ...params({ base: base({ items: [...items('big', 1, 30), linked], repos: [{ repo: 'big', ok: true, count: 30, truncated: false }, { repo: 'small', ok: true, count: 1, truncated: false }], totals: { big: 100, small: 1 }, ciRepos: ['small'] }) }), fetchImpl: fetchMore }))
    await waitFor(() => expect(fetchMore).toHaveBeenCalledTimes(3))
    await waitFor(() => expect(result.current.loading).toBe(false))
    const bodies = fetchMore.mock.calls.map(([, init]) => JSON.parse(init.body))
    expect(bodies[0].ciRepos).toEqual(['small'])
    expect(bodies[1].ciRepos).toEqual([])
    expect(bodies[1].continuation).toEqual([{ repo: 'big', cursor: 'c60', pages: 2 }])
    expect(bodies[2].ciRepos).toEqual(['extra'])
    expect(bodies[2].continuation).toBeUndefined()
    await waitFor(() => expect(result.current.items.find((i) => i.key === 'small#9').linkedPrs[0].ci).toBe('failing'))
    await waitFor(() => expect(result.current.items.find((i) => i.key === 'big#61').linkedPrs[0].ci).toBe('passing'))
    expect(result.current.partial).toBe(false)
    expect(result.current.reasons).toEqual([])
  })

  test('כשל בבקשת ההמשך: נשארים חלקיים עם הסבר ("הטעינה ברקע נכשלה"), ומה שנטען נשאר מוצג', async () => {
    const fetchMore = vi.fn(async () => ({ ok: false, status: 502, json: async () => ({ ok: false }) }))
    const { result } = renderHook(() => useProgressiveHub({ ...params(), fetchImpl: fetchMore }))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.partial).toBe(true)
    expect(result.current.reasons.map((r) => r.code)).toContain('more-failed')
    expect(result.current.total).toBe(33)
    expect(fetchMore).toHaveBeenCalledTimes(1)
  })

  test('ביטול בקשות שהתיישנו: שינוי נתוני השרת (version) מבטל את הבקשה שבדרך ומתעלם מהתשובה שלה', async () => {
    let signalOfFirst = null
    let release
    const gate = new Promise((r) => { release = r })
    const fetchMore = vi.fn(async (_url, init) => {
      if (!signalOfFirst) {
        signalOfFirst = init.signal
        await gate
        return ok({ items: items('stale', 1, 5), repos: [{ repo: 'stale', ok: true, count: 5, truncated: false }], continuation: null, totals: {}, ciRepos: [], ci: null })
      }
      return ok({ items: items('big', 31, 100), repos: [{ repo: 'big', ok: true, count: 70, truncated: false }], continuation: null, totals: { big: 100 }, ciRepos: [], ci: null })
    })
    const { result, rerender } = renderHook((p) => useProgressiveHub({ ...p, fetchImpl: fetchMore }), { initialProps: params() })
    await waitFor(() => expect(fetchMore).toHaveBeenCalledTimes(1))
    rerender(params({ version: 'v2', base: base({ continuation: [{ repo: 'big', cursor: 'c30', pages: 1 }] }) }))
    expect(signalOfFirst.aborted).toBe(true)
    await act(async () => { release() })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.items.some((i) => i.repo === 'stale')).toBe(false)
    expect(result.current.total).toBe(103)
  })

  test('כשהמסך ממתין לטעינה מחדש מהשרת (paused) — לא נשלחות בקשות, והבקשה שבדרך מבוטלת', async () => {
    const fetchMore = vi.fn(() => new Promise(() => {}))
    const { rerender } = renderHook((p) => useProgressiveHub({ ...p, fetchImpl: fetchMore }), { initialProps: params() })
    await waitFor(() => expect(fetchMore).toHaveBeenCalledTimes(1))
    const signal = fetchMore.mock.calls[0][1].signal
    rerender(params({ enabled: false }))
    expect(signal.aborted).toBe(true)
  })

  test('אין מה להמשיך (שרת החזיר הכול בשלב אחד): בלי בקשות, ושלם', () => {
    const fetchMore = vi.fn()
    const { result } = renderHook(() => useProgressiveHub({ ...params({ base: base({ continuation: null, repos: [{ repo: 'big', ok: true, count: 30, truncated: false }, { repo: 'small', ok: true, count: 3, truncated: false }], totals: { big: 30, small: 3 } }) }), fetchImpl: fetchMore }))
    expect(fetchMore).not.toHaveBeenCalled()
    expect(result.current.partial).toBe(false)
    expect(result.current.loading).toBe(false)
  })
})
