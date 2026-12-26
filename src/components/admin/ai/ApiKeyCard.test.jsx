import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const { saveApiKeyMock } = vi.hoisted(() => ({ saveApiKeyMock: vi.fn() }))
vi.mock('./aiAdminApi', () => ({ saveApiKey: saveApiKeyMock }))

import ApiKeyCard from './ApiKeyCard'

const KEY = `sk-ant-api03-${'a'.repeat(40)}`

beforeEach(() => {
  saveApiKeyMock.mockReset().mockResolvedValue({ settings: { fresh: true } })
})

describe('ApiKeyCard', () => {
  it('מפתח מ-env — מוצג המקור והרמז, בלי טופס עריכה', () => {
    render(<ApiKeyCard field="api" info={{ source: 'env', hint: '…1234' }} onSaved={vi.fn()} />)
    expect(screen.getByText('מוגדר בשרת (משתנה סביבה)')).toBeInTheDocument()
    expect(screen.getByText('…1234')).toBeInTheDocument()
    expect(screen.getByText('ANTHROPIC_API_KEY')).toBeInTheDocument()
    expect(screen.queryByLabelText(/מפתח/, { selector: 'input' })).toBeNull()
  })

  it('שמירה: שדה סיסמה, נשלח לשרת, והשדה מתרוקן מיד אחרי ההצלחה', async () => {
    const onSaved = vi.fn()
    const user = userEvent.setup()
    render(<ApiKeyCard field="api" info={{ source: null, hint: null }} onSaved={onSaved} />)
    const input = screen.getByLabelText('מפתח')
    expect(input).toHaveAttribute('type', 'password')
    expect(input).toHaveAttribute('autocomplete', 'off')
    await user.type(input, KEY)
    await user.click(screen.getByRole('button', { name: 'שמור מפתח' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ fresh: true }))
    expect(saveApiKeyMock).toHaveBeenCalledWith('api', KEY)
    expect(input).toHaveValue('')
    expect(screen.getByText('המפתח נשמר.')).toBeInTheDocument()
  })

  it('שגיאה מהשרת — מוצגת ליד השדה', async () => {
    saveApiKeyMock.mockRejectedValue(new Error('זה לא נראה כמו מפתח API'))
    const user = userEvent.setup()
    render(<ApiKeyCard field="api" info={{ source: null, hint: null }} onSaved={vi.fn()} />)
    await user.type(screen.getByLabelText('מפתח'), 'sk-bad')
    await user.click(screen.getByRole('button', { name: 'שמור מפתח' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('זה לא נראה כמו מפתח API')
    expect(screen.getByLabelText('מפתח')).toHaveAttribute('aria-invalid', 'true')
  })

  it('מחיקה — רק אחרי אישור, ונשלח ערך ריק', async () => {
    const user = userEvent.setup()
    render(<ApiKeyCard field="api" info={{ source: 'db', hint: '…aaaa', updatedAt: '2026-12-20T10:00:00Z', updatedByName: 'דוד' }} onSaved={vi.fn()} />)
    expect(screen.getByLabelText('מפתח חדש (במקום הנוכחי)')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'מחק מפתח' }))
    expect(saveApiKeyMock).not.toHaveBeenCalled()
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'מחק' }))
    await waitFor(() => expect(saveApiKeyMock).toHaveBeenCalledWith('api', ''))
  })

  it('מפתח שאי אפשר לפענח — אזהרה', () => {
    render(<ApiKeyCard field="admin" info={{ source: 'db', hint: '…abcd', decryptable: false }} onSaved={vi.fn()} />)
    expect(screen.getByText('אי אפשר לפענח את המפתח השמור')).toBeInTheDocument()
  })
})
