import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { useItemDetails } from './useItemDetails'

afterEach(() => vi.unstubAllGlobals())
test('a late body from an aborted item cannot replace the currently selected item', async () => {
  let oldBody
  const oldJson = new Promise((resolve) => { oldBody = resolve })
  const fetchMock = vi.fn()
    .mockResolvedValueOnce({ ok: true, status: 200, json: () => oldJson })
    .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ details: { body: 'current' } }) })
  vi.stubGlobal('fetch', fetchMock)
  const a = { kind: 'issue', repo: 'otzaria', number: 1, key: 'otzaria#1' }
  const { result, rerender } = renderHook(({ item }) => useItemDetails(item), { initialProps: { item: a } })
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
  rerender({ item: { ...a, number: 2, key: 'otzaria#2' } })
  await waitFor(() => expect(result.current.details?.body).toBe('current'))
  await act(async () => oldBody({ details: { body: 'stale' } }))
  expect(result.current.details.body).toBe('current')
})
