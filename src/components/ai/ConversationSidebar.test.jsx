import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AiChatProvider, { useAiStore } from './AiChatProvider'
import ConversationSidebar from './ConversationSidebar'

let params = {}
vi.mock('next/navigation', () => ({ useParams: () => params, useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/library/ai' }))

const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString()
const DAY = 86_400_000

function conv(id, over = {}) {
  return { id, title: `שיחה ${id}`, createdByName: 'דנה', lastMessageAt: iso(0), updatedAt: iso(0), messageCount: 2, forkedFrom: null, activeRun: null, ...over }
}

function Loader() {
  const store = useAiStore()
  useEffect(() => {
    store.loadList('')
  }, [store])
  return null
}

function renderSidebar() {
  return render(
    <AiChatProvider viewerName="דנה">
      <Loader />
      <ConversationSidebar />
    </AiChatProvider>,
  )
}

describe('ConversationSidebar', () => {
  let fetchMock
  beforeEach(() => {
    params = { id: 'b' }
    fetchMock = vi.fn(async (url) => {
      const u = String(url)
      if (u.includes('q=')) return new Response(JSON.stringify({ conversations: [conv('z', { title: 'נמצאה', snippet: '…קטע מתוך ההודעה…' })], nextCursor: null }))
      if (u.includes('cursor=n1')) return new Response(JSON.stringify({ conversations: [conv('d', { lastMessageAt: iso(60 * DAY), updatedAt: iso(60 * DAY) })], nextCursor: null }))
      return new Response(
        JSON.stringify({
          conversations: [
            conv('a'),
            conv('b', { lastMessageAt: iso(60_000), updatedAt: iso(60_000), activeRun: { userName: 'יוסי' }, forkedFrom: { conversationId: 'a', title: 'שיחה a' } }),
            conv('c', { lastMessageAt: iso(40 * DAY), updatedAt: iso(40 * DAY) }),
          ],
          nextCursor: 'n1',
        }),
      )
    })
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('מקבץ לפי תקופה, מסמן את השיחה הפעילה, ריצה והסתעפות', async () => {
    renderSidebar()
    const today = await screen.findByRole('region', { name: 'היום' })
    expect(within(today).getAllByRole('link').map((l) => l.textContent)).toEqual([expect.stringContaining('שיחה a'), expect.stringContaining('שיחה b')])
    expect(screen.getByRole('region', { name: 'תקופות קודמות' })).toHaveTextContent('שיחה c')
    const active = screen.getByRole('link', { current: 'page' })
    expect(active).toHaveTextContent('שיחה b')
    expect(active).toHaveTextContent('תשובה נכתבת עכשיו')
    expect(active).toHaveTextContent('הסתעפות')
    expect(active).toHaveAttribute('href', '/library/ai/b')
    expect(screen.getAllByText('דנה').length).toBeGreaterThan(0)
  })

  it('טעינת שיחות נוספות בכפתור', async () => {
    renderSidebar()
    await screen.findByText('שיחה a')
    await userEvent.click(screen.getByRole('button', { name: 'שיחות נוספות' }))
    await screen.findByText('שיחה d')
    expect(screen.queryByRole('button', { name: 'שיחות נוספות' })).not.toBeInTheDocument()
  })

  it('חיפוש בשרת מציג קטע מתוך התוכן', async () => {
    renderSidebar()
    await screen.findByText('שיחה a')
    await userEvent.type(screen.getByRole('searchbox', { name: 'חיפוש בשיחות' }), 'קטע{Enter}')
    await screen.findByText('נמצאה')
    expect(screen.getByText('…קטע מתוך ההודעה…')).toBeInTheDocument()
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).includes('q=%D7%A7%D7%98%D7%A2'))).toBe(true))
  })
})
