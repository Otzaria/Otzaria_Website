import { afterEach, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AiChatShell from './AiChatShell'

vi.mock('@/components/layout/Header', () => ({ default: () => null }))
vi.mock('next/navigation', () => ({ usePathname: () => '/library/ai', useParams: () => ({}) }))

afterEach(() => vi.unstubAllGlobals())

it('כשל בטעינת רשימת השיחות לא מייצר לולאת בקשות; ניסיון חוזר מפורש עובד', async () => {
  const fetchMock = vi.fn()
    .mockRejectedValueOnce(new TypeError('network unavailable'))
    .mockResolvedValue(new Response(JSON.stringify({ conversations: [], nextCursor: null }), {
      headers: { 'content-type': 'application/json' },
    }))
  vi.stubGlobal('fetch', fetchMock)
  render(<AiChatShell viewerName="בודק"><p>שיחה</p></AiChatShell>)
  expect(await screen.findByText('אין חיבור לשרת. בדקו את החיבור ונסו שוב.')).toBeInTheDocument()
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)) })
  expect(fetchMock).toHaveBeenCalledTimes(1)
  await userEvent.click(screen.getByRole('button', { name: 'נסה שוב' }))
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
  expect(await screen.findByText('עדיין אין שיחות. אפשר להתחיל שיחה חדשה.')).toBeInTheDocument()
})
