import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import QuotaBlockedNotice from './QuotaBlockedNotice'

const quota = {
  session: { percent: 100, resetText: 'בעוד שעה' },
  week: { percent: 50, resetText: '' },
  blocked: false,
  exceeded: 'session',
  message: 'המכסה של הסשן נוצלה'
}

describe('QuotaBlockedNotice', () => {
  it('quota — כותרת, הודעה ופאנל קומפקטי', () => {
    render(<QuotaBlockedNotice code="quota" quota={quota} />)
    expect(screen.getByText('הגעת למכסת השימוש')).toBeInTheDocument()
    expect(screen.getByText('המכסה של הסשן נוצלה')).toBeInTheDocument()
    expect(screen.getByText('סשן נוכחי (5 שעות)')).toBeInTheDocument()
    expect(screen.getByText('מתאפס בעוד שעה')).toBeInTheDocument()
    // ההודעה לא מוכפלת בתוך הפאנל
    expect(screen.getAllByText('המכסה של הסשן נוצלה')).toHaveLength(1)
  })

  it('budget — שגיאה בלי פאנל', () => {
    render(<QuotaBlockedNotice code="budget" />)
    expect(screen.getByRole('alert')).toHaveTextContent("תקרת התקציב החודשית של הצ'אט נוצלה")
    expect(screen.getByText('אפשר לפנות למנהל המערכת')).toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).toBeNull()
  })

  it('סגירה רק כשיש onDismiss', async () => {
    const onDismiss = vi.fn()
    const { rerender } = render(<QuotaBlockedNotice code="budget" />)
    expect(screen.queryByRole('button', { name: 'סגירה' })).toBeNull()
    rerender(<QuotaBlockedNotice code="budget" onDismiss={onDismiss} />)
    await userEvent.click(screen.getByRole('button', { name: 'סגירה' }))
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })
})
