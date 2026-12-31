import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import UsageDialog from './UsageDialog'

const QUOTA = {
  session: { percent: 12, resetText: 'בעוד שעה' },
  week: { percent: 40, resetText: '' },
  blocked: false,
  exceeded: null,
  message: null
}

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: true })
})
afterEach(() => vi.unstubAllGlobals())

describe('UsageDialog', () => {
  it('טעינה ואז פאנל', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ quota: QUOTA }) })))
    render(<UsageDialog onClose={() => {}} />)
    expect(screen.getByRole('dialog', { name: 'שימוש' })).toBeInTheDocument()
    expect(screen.getByText('טוען נתוני שימוש…')).toBeInTheDocument()
    expect(await screen.findByText('12% בשימוש')).toBeInTheDocument()
    expect(screen.getByText('המכסות אישיות ומתאפסות אוטומטית')).toBeInTheDocument()
  })

  it('שגיאה וניסיון חוזר', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, json: async () => ({}) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ quota: QUOTA }) })
    vi.stubGlobal('fetch', fetchMock)
    render(<UsageDialog onClose={() => {}} />)
    expect(await screen.findByText('לא הצלחנו לטעון את נתוני השימוש')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'נסה שוב' }))
    await waitFor(() => expect(screen.getByText('12% בשימוש')).toBeInTheDocument())
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
