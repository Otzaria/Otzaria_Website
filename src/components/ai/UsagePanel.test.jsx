import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import UsagePanel from './UsagePanel'

const base = {
  session: { percent: 35, resetText: 'בעוד שעתיים' },
  week: { percent: 82.4, resetText: 'בעוד 3 ימים' },
  blocked: false,
  exceeded: null,
  message: null
}

describe('UsagePanel', () => {
  it('מציג שתי שורות עם אחוזים ואיפוס', () => {
    render(<UsagePanel quota={base} />)
    expect(screen.getByText('סשן נוכחי (5 שעות)')).toBeInTheDocument()
    expect(screen.getByText('שבוע נוכחי')).toBeInTheDocument()
    expect(screen.getByText('35% בשימוש')).toBeInTheDocument()
    expect(screen.getByText('82% בשימוש')).toBeInTheDocument()
    expect(screen.getByText('מתאפס בעוד שעתיים')).toBeInTheDocument()
    expect(screen.getByText('מתאפס בעוד 3 ימים')).toBeInTheDocument()
    expect(screen.getAllByRole('progressbar')).toHaveLength(2)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('דולרים רק כשקיימים (מנהל)', () => {
    const { rerender } = render(<UsagePanel quota={base} />)
    expect(screen.queryByText(/מתוך/)).toBeNull()
    rerender(<UsagePanel quota={{ ...base, session: { ...base.session, usedUsd: 1.25, limitUsd: 5 } }} />)
    expect(screen.getByText('$1.25 מתוך $5.00')).toBeInTheDocument()
  })

  it('חסום — הודעת השרת', () => {
    render(<UsagePanel quota={{ ...base, blocked: true, exceeded: 'blocked', message: 'חסום על ידי מנהל' }} />)
    expect(screen.getByRole('status')).toHaveTextContent('חסום על ידי מנהל')
  })

  it('חריגה בלי הודעה — טקסט ברירת מחדל', () => {
    render(<UsagePanel quota={{ ...base, exceeded: 'session' }} />)
    expect(screen.getByRole('status')).toHaveTextContent('המכסה של הסשן הנוכחי נוצלה')
  })

  it('בלי quota — לא מרנדר', () => {
    const { container } = render(<UsagePanel quota={null} />)
    expect(container).toBeEmptyDOMElement()
  })
})
