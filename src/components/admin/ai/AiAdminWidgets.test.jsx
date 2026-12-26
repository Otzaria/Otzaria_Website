import { describe, it, expect } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import QuotaBar from './QuotaBar'
import DailyChart from './DailyChart'
import BudgetBar from './BudgetBar'

const NOW = new Date('2026-12-22T10:00:00Z').getTime()

describe('QuotaBar', () => {
  it('אחוז, דולרים, זמן איפוס ופס נגיש', () => {
    render(<QuotaBar title="סשן נוכחי (5 שעות)" now={NOW} bar={{ percent: 45, usedUsd: 0.9, limitUsd: 2, resetsAt: '2026-12-22T12:15:00Z' }} />)
    expect(screen.getByText('45% בשימוש')).toBeInTheDocument()
    expect(screen.getByText('מתאפס בעוד שעתיים ו-15 דקות')).toBeInTheDocument()
    const bar = screen.getByRole('progressbar', { name: 'סשן נוכחי (5 שעות)' })
    expect(bar).toHaveAttribute('aria-valuenow', '45')
    expect(bar).toHaveAttribute('aria-valuetext', '45% בשימוש, $0.90 מתוך $2.00')
  })

  it('מכסה מלאה — תג "נוצלה"; חלון שלא נפתח — הסבר', () => {
    render(<QuotaBar title="שבוע" now={NOW} bar={{ percent: 100, usedUsd: 10, limitUsd: 10, resetsAt: null }} />)
    expect(screen.getByText('נוצלה')).toBeInTheDocument()
    expect(screen.getByText('החלון ייפתח בבקשה הבאה')).toBeInTheDocument()
  })
})

describe('DailyChart', () => {
  it('העמודות חזותיות בלבד, והנתונים בטבלה לקורא המסך', () => {
    const { container } = render(<DailyChart granularity="day" series={[
      { date: '2026-12-21', costUsd: 0, calls: 0 },
      { date: '2026-12-22', costUsd: 1.5, calls: 7 },
    ]} />)
    const table = screen.getByRole('table', { name: 'עלות משוערת וקריאות לפי יום' })
    expect(within(table).getByRole('rowheader', { name: '22.12' })).toBeInTheDocument()
    expect(within(table).getByText('$1.50')).toBeInTheDocument()
    expect(container.querySelector('[aria-hidden="true"] [title="22.12 · $1.50 · 7 קריאות"]')).not.toBeNull()
  })

  it('בלי נתונים — הודעה', () => {
    render(<DailyChart granularity="month" series={[]} />)
    expect(screen.getByText('אין עדיין שימוש להציג.')).toBeInTheDocument()
  })
})

describe('BudgetBar', () => {
  it('תקרה שנוצלה — אחוז והודעת חסימה', () => {
    render(<BudgetBar month={{ spentUsd: 120, budgetUsd: 100, exceeded: true }} />)
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100')
    expect(screen.getByText('התקרה החודשית נוצלה')).toBeInTheDocument()
  })

  it('ללא תקרה — בלי פס', () => {
    render(<BudgetBar month={{ spentUsd: 3, budgetUsd: 0, exceeded: false }} />)
    expect(screen.queryByRole('progressbar')).toBeNull()
    expect(screen.getByText(/ללא תקרה חודשית/)).toBeInTheDocument()
  })
})
