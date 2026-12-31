import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const { saveUserLimitMock } = vi.hoisted(() => ({ saveUserLimitMock: vi.fn() }))
vi.mock('./aiAdminApi', () => ({ saveUserLimit: saveUserLimitMock }))

import UserLimitDialog from './UserLimitDialog'

const USER = { id: 'u1', name: 'דוד', overrides: { sessionLimitUsd: 3, weeklyLimitUsd: null, blocked: false, note: '' } }
const DEFAULTS = { sessionLimitUsd: 2, weeklyLimitUsd: 10 }

beforeEach(() => {
  saveUserLimitMock.mockReset().mockResolvedValue({ user: { id: 'u1', updated: true } })
})

describe('UserLimitDialog', () => {
  it('ריק = ברירת מחדל (placeholder), ונשלח רק מה שהשתנה', async () => {
    const onSaved = vi.fn()
    const user = userEvent.setup()
    render(<UserLimitDialog user={USER} defaults={DEFAULTS} onClose={vi.fn()} onSaved={onSaved} />)
    const session = screen.getByLabelText('מכסת סשן (5 שעות)')
    expect(session).toHaveValue('3')
    expect(screen.getByLabelText('מכסה שבועית')).toHaveAttribute('placeholder', 'ברירת מחדל: $10.00')
    await user.clear(session)
    await user.click(screen.getByRole('switch', { name: 'חסום משימוש ב-AI' }))
    await user.click(screen.getByRole('button', { name: 'שמור' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ id: 'u1', updated: true }))
    expect(saveUserLimitMock).toHaveBeenCalledWith('u1', { sessionLimitUsd: null, blocked: true })
  })

  it('ערך לא תקין — שגיאה ליד השדה, בלי שליחה', async () => {
    const user = userEvent.setup()
    render(<UserLimitDialog user={USER} defaults={DEFAULTS} onClose={vi.fn()} onSaved={vi.fn()} />)
    await user.type(screen.getByLabelText('מכסה שבועית'), 'abc')
    await user.click(screen.getByRole('button', { name: 'שמור' }))
    expect(await screen.findByText(/מספר בין 0 ל-5000/)).toBeInTheDocument()
    expect(saveUserLimitMock).not.toHaveBeenCalled()
  })

  it('בלי שינוי — נסגר בלי בקשה', async () => {
    const onClose = vi.fn()
    const user = userEvent.setup()
    render(<UserLimitDialog user={USER} defaults={DEFAULTS} onClose={onClose} onSaved={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: 'שמור' }))
    expect(onClose).toHaveBeenCalled()
    expect(saveUserLimitMock).not.toHaveBeenCalled()
  })

  it('שגיאת שרת — מוצגת בחלון', async () => {
    saveUserLimitMock.mockRejectedValue(new Error('לא הצלחנו לשמור את המכסה'))
    const user = userEvent.setup()
    render(<UserLimitDialog user={USER} defaults={DEFAULTS} onClose={vi.fn()} onSaved={vi.fn()} />)
    await user.type(screen.getByLabelText('הערה פנימית'), 'בדיקה')
    await user.click(screen.getByRole('button', { name: 'שמור' }))
    expect(await screen.findByText('לא הצלחנו לשמור את המכסה')).toBeInTheDocument()
  })
})
