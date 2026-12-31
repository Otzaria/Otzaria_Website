import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LIMITS } from '@/lib/ai/adminSettings'
import GeneralTab from './GeneralTab'

const SETTINGS = {
  webTools: true, githubTools: true, defaultSessionLimitUsd: 2, defaultWeeklyLimitUsd: 10, monthlyBudgetUsd: 100,
  extraInstructions: '', caps: LIMITS,
}

describe('GeneralTab', () => {
  it('נשלח רק מה שהשתנה, והטופס מתעדכן ממה שהשרת שמר', async () => {
    const onSave = vi.fn(async (patch) => ({ ...SETTINGS, monthlyBudgetUsd: patch.monthlyBudgetUsd, webTools: patch.webTools }))
    const user = userEvent.setup()
    render(<GeneralTab settings={SETTINGS} onSave={onSave} />)
    await user.click(screen.getByRole('switch', { name: 'חיפוש וקריאת דפים ברשת' }))
    const budget = screen.getByLabelText('תקרה חודשית (כל המשתמשים)')
    await user.clear(budget)
    await user.type(budget, '250')
    await user.click(screen.getByRole('button', { name: 'שמור שינויים' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ webTools: false, monthlyBudgetUsd: 250 }))
    expect(await screen.findByText('השינויים נשמרו.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'שמור שינויים' })).toBeDisabled()
  })

  it('שדה ריק או שגוי — שגיאה, בלי שליחה', async () => {
    const onSave = vi.fn()
    const user = userEvent.setup()
    render(<GeneralTab settings={SETTINGS} onSave={onSave} />)
    await user.clear(screen.getByLabelText('מכסת סשן (5 שעות)'))
    await user.click(screen.getByRole('button', { name: 'שמור שינויים' }))
    expect(screen.getByText(`מספר בין 0 ל-${LIMITS.sessionUsd}`)).toBeInTheDocument()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('שבועית קטנה מהסשן — רמז', async () => {
    const user = userEvent.setup()
    render(<GeneralTab settings={SETTINGS} onSave={vi.fn()} />)
    const week = screen.getByLabelText('מכסה שבועית')
    await user.clear(week)
    await user.type(week, '1')
    expect(screen.getByText(/המכסה השבועית קטנה ממכסת הסשן/)).toBeInTheDocument()
  })

  it('שגיאה מהשרת (למשל התנגשות) — מוצגת', async () => {
    const onSave = vi.fn().mockRejectedValue(new Error('ההגדרות שונו בינתיים'))
    const user = userEvent.setup()
    render(<GeneralTab settings={SETTINGS} onSave={onSave} />)
    await user.click(screen.getByRole('switch', { name: 'כלי GitHub' }))
    await user.click(screen.getByRole('button', { name: 'שמור שינויים' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('ההגדרות שונו בינתיים')
  })
})
