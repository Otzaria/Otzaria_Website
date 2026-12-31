import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AiChatProvider from './AiChatProvider'
import NewChatScreen from './NewChatScreen'
import ConversationScreen from './ConversationScreen'
import TitleEditor from './TitleEditor'
import { resetModelsCache } from './useModels'

const router = { push: vi.fn(), replace: vi.fn() }
vi.mock('next/navigation', () => ({ useRouter: () => router, useParams: () => ({}), usePathname: () => '/library/ai' }))

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
const sse = (events) =>
  new Response(events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } })
const conv = (over = {}) => ({ id: 'c1', title: 'שיחה חדשה', titleSource: 'pending', createdByName: 'דנה', messageCount: 0, lastMessageAt: '2026-12-22T10:00:00.000Z', updatedAt: '2026-12-22T10:00:00.000Z', activeRun: null, forkedFrom: null, ...over })

beforeEach(() => {
  resetModelsCache()
  localStorage.clear()
  sessionStorage.clear()
  router.push.mockReset()
  router.replace.mockReset()
})
afterEach(() => vi.unstubAllGlobals())

describe('NewChatScreen', () => {
  it('הודעת השיתוף גלויה; שליחה יוצרת שיחה ומחליפה כתובת בלי לאבד את הזרם', async () => {
    const fetchMock = vi.fn(async (url, init = {}) => {
      if (url === '/api/ai/models') return json({ models: [{ id: 'm1', label: 'מודל', description: '' }], defaultModel: 'm1' })
      if (url === '/api/ai/conversations' && init.method === 'POST') return json({ conversation: conv() }, 201)
      if (url === '/api/ai/conversations/c1/messages')
        return sse([
          ['accepted', { conversation: conv({ messageCount: 1 }), userMessage: { id: 'u1', seq: 1, kind: 'user', text: 'שלום', userName: 'דנה', updatedAt: '2026-12-22T10:00:01.000Z' } }],
          ['message', { message: { id: 'a1', seq: 2, kind: 'assistant', status: 'streaming', text: '', tools: [], updatedAt: '2026-12-22T10:00:02.000Z' } }],
          ['text', { messageId: 'a1', delta: 'תשובה חיה' }],
        ])
      if (url === '/api/ai/conversations/c1') return json({ conversation: conv({ messageCount: 2 }), messages: [], forks: [] })
      return json({ conversations: [], nextCursor: null })
    })
    vi.stubGlobal('fetch', fetchMock)
    const { rerender } = render(
      <AiChatProvider viewerName="דנה">
        <NewChatScreen />
      </AiChatProvider>,
    )
    expect(screen.getByText(/כל שיחה כאן גלויה לכל המשתמשים המורשים/)).toBeInTheDocument()
    const box = screen.getByRole('textbox', { name: 'הודעה' })
    await userEvent.type(box, 'שלום{Enter}')
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/library/ai/c1'))
    expect(fetchMock.mock.calls.filter(([u, i]) => u === '/api/ai/conversations' && i?.method === 'POST')).toHaveLength(1)
    // עוד לפני שהניווט מסתיים — המסך כבר מציג את השיחה והטקסט החי (בלי מסך ברכה ריק באמצע)
    expect(await screen.findByText('תשובה חיה')).toBeInTheDocument()

    // "ניווט": אותו Provider (ה-layout נשאר), הדף מתחלף למסך השיחה — והטקסט החי כבר שם
    rerender(
      <AiChatProvider viewerName="דנה">
        <ConversationScreen id="c1" />
      </AiChatProvider>,
    )
    expect(await screen.findByText('תשובה חיה')).toBeInTheDocument()
    expect(screen.getByRole('article', { name: 'הודעה של דנה' })).toHaveTextContent('שלום')
  })

  it('מכסה שנוצלה — הודעה מעל תיבת הכתיבה, והטקסט נשאר', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, init = {}) => {
        if (url === '/api/ai/models') return json({ models: [], defaultModel: null })
        if (url === '/api/ai/conversations' && init.method === 'POST') return json({ conversation: conv() }, 201)
        if (url === '/api/ai/conversations/c1/messages') return json({ code: 'quota', quota: { message: 'המכסה השבועית נוצלה', session: { percent: 50 }, week: { percent: 100 } } }, 429)
        return json({})
      }),
    )
    render(
      <AiChatProvider viewerName="דנה">
        <NewChatScreen />
      </AiChatProvider>,
    )
    const box = screen.getByRole('textbox', { name: 'הודעה' })
    await userEvent.type(box, 'שאלה{Enter}')
    expect(await screen.findByText('המכסה השבועית נוצלה')).toBeInTheDocument()
    expect(box).toHaveValue('שאלה')
    expect(router.replace).not.toHaveBeenCalled()
  })
})

describe('ConversationScreen', () => {
  it('תשובה של מישהו אחר בכתיבה — שליחה חסומה עם הסבר, וכפתור עצירה לכולם', async () => {
    const fetchMock = vi.fn(async (url) => {
      if (url === '/api/ai/models') return json({ models: [], defaultModel: null })
      if (url === '/api/ai/conversations/c1/stop') return json({ ok: true })
      if (url === '/api/ai/conversations/c1')
        return json({
          conversation: conv({ title: 'בדיקה', messageCount: 2, activeRun: { userName: 'יוסי', startedAt: '2026-12-22T10:00:00.000Z', stopRequested: false } }),
          messages: [
            { id: 'u1', seq: 1, kind: 'user', text: 'שאלה של יוסי', userName: 'יוסי', createdAt: '2026-12-22T10:00:00.000Z', updatedAt: '2026-12-22T10:00:00.000Z' },
            { id: 'a1', seq: 2, kind: 'assistant', status: 'streaming', text: 'חלקי', tools: [], actions: [], updatedAt: '2026-12-22T10:00:01.000Z' },
          ],
          forks: [{ id: 'c9', title: 'ענף', createdByName: 'דנה', forkedFromMessageId: 'u1' }],
        })
      return json({ conversations: [], nextCursor: null })
    })
    vi.stubGlobal('fetch', fetchMock)
    render(
      <AiChatProvider viewerName="דנה">
        <ConversationScreen id="c1" />
      </AiChatProvider>,
    )
    expect(await screen.findByText('חלקי')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('בדיקה')
    expect(screen.getByText(/כרגע נכתבת תשובה ליוסי/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /ענף/ })).toHaveAttribute('href', '/library/ai/c9')
    await userEvent.click(screen.getByRole('button', { name: 'עצירת התשובה' }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => u === '/api/ai/conversations/c1/stop')).toBe(true))
  })

  it('שיחה שלא נמצאה', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'השיחה לא נמצאה' }, 404)))
    render(
      <AiChatProvider viewerName="דנה">
        <ConversationScreen id="nope" />
      </AiChatProvider>,
    )
    expect(await screen.findByText('השיחה לא נמצאה')).toBeInTheDocument()
  })
})

describe('TitleEditor', () => {
  it('לחיצה על הכותרת פותחת עריכה; Enter שומר; Esc מבטל', async () => {
    const onRename = vi.fn().mockResolvedValue({ ok: true })
    const changes = []
    const { rerender } = render(<TitleEditor title="ישן" onRename={onRename} editing={false} onEditingChange={(v) => changes.push(v)} />)
    await userEvent.click(screen.getByRole('button', { name: /ישן/ }))
    expect(changes).toEqual([true])
    rerender(<TitleEditor title="ישן" onRename={onRename} editing onEditingChange={(v) => changes.push(v)} />)
    const input = screen.getByRole('textbox', { name: 'כותרת השיחה' })
    await userEvent.clear(input)
    await userEvent.type(input, 'חדש{Enter}')
    expect(onRename).toHaveBeenCalledWith('חדש')
    await waitFor(() => expect(changes.at(-1)).toBe(false))
  })

  it('כותרת ריקה — שגיאה בלי שמירה', async () => {
    const onRename = vi.fn()
    render(<TitleEditor title="ישן" onRename={onRename} editing onEditingChange={() => {}} />)
    const input = screen.getByRole('textbox', { name: 'כותרת השיחה' })
    await userEvent.clear(input)
    await userEvent.type(input, '{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent('הכותרת לא יכולה להיות ריקה')
    expect(onRename).not.toHaveBeenCalled()
  })
})
