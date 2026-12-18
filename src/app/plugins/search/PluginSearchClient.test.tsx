import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import PluginSearchClient from './PluginSearchClient'
import type { PluginSearchResult } from '@/components/plugins/types'

vi.mock('@/components/providers/DialogContext', () => ({ useDialog: () => ({ showAlert: vi.fn() }) }))
vi.mock('@/components/plugins/useDirectInstall', () => ({ useDirectInstall: () => ({ installState: { phase: 'idle' }, install: vi.fn() }) }))

vi.mock('@/components/plugins/listing/PluginResultRow', () => ({
  default: ({ plugin }: { plugin: { name: string } }) => <span>{plugin.name}</span>,
  PluginResultRowSkeleton: () => <span>loading</span>,
}))

const fetchMock = vi.fn(async (url: string): Promise<{ ok: boolean; json: () => Promise<unknown> }> => ({
  ok: true,
  json: async () => url.includes('/search?')
    ? { query: new URL(url, window.location.origin).searchParams.get('q'), total: 0, results: [] }
    : [],
}))

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockClear()
  window.history.replaceState(null, '', '/plugins/search?q=first')
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('Back restores the query and section together, including an empty query', async () => {
  render(<PluginSearchClient initialQuery="first" initialResults={{ query: 'first', total: 0, relaxed: false, results: [] }} />)
  fireEvent.click(screen.getByRole('radio', { name: /הרחבות/ }))
  await act(async () => { await vi.advanceTimersByTimeAsync(1) })
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'second' } })
  await act(async () => { await vi.advanceTimersByTimeAsync(300) })

  window.history.replaceState(null, '', '/plugins/search?q=first')
  fireEvent.popState(window)
  await act(async () => { await vi.advanceTimersByTimeAsync(1) })
  expect(screen.getByRole('searchbox')).toHaveValue('first')
  expect(screen.getByRole('radio', { name: /תוספים/ })).toHaveAttribute('aria-checked', 'true')
  expect(fetchMock).toHaveBeenLastCalledWith(expect.stringContaining('q=first&limit=20&offset=0&section=verified'), expect.anything())

  window.history.replaceState(null, '', '/plugins/search?section=independent')
  fireEvent.popState(window)
  expect(screen.getByRole('searchbox')).toHaveValue('')
  expect(window.location.search).toBe('?section=independent')
})

it('switching sections removes the previous section results while the request is pending', () => {
  render(<PluginSearchClient initialQuery="first" initialResults={{
    query: 'first', total: 1, relaxed: false,
    results: [{ id: 'v', name: 'verified result', isVerified: true } as PluginSearchResult],
  }} />)
  expect(screen.getByText('verified result')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('radio', { name: /הרחבות/ }))
  expect(screen.queryByText('verified result')).not.toBeInTheDocument()
})

it('empty search links keep the active section in the listing and category suggestions', async () => {
  window.history.replaceState(null, '', '/plugins/search?q=first&section=independent')
  fetchMock.mockResolvedValueOnce({ ok: true, json: async () => [{ id: 'c1', slug: 'study-tools', name: 'כלי לימוד', pluginCount: 1 }] })
  await act(async () => {
    render(<PluginSearchClient initialQuery="first" initialSection="independent" initialResults={{ query: 'first', total: 0, relaxed: false, results: [] }} />)
  })
  expect(screen.getByRole('link', { name: /לכל התוספים/ })).toHaveAttribute('href', '/plugins/all?section=independent')
  expect(screen.getByRole('link', { name: /כלי לימוד/ })).toHaveAttribute('href', '/plugins/category/study-tools?section=independent')
})
