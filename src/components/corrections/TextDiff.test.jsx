import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import TextDiff from './TextDiff'
import UnifiedDiff from './UnifiedDiff'

describe('TextDiff', () => {
  it('כותרות ברירת המחדל נשארות תואמות להיסטוריה ול-ChangeDiff', () => {
    const { container } = render(<TextDiff before="לפני" after="אחרי" />)
    expect(screen.getByText('לפני (במקור)')).toBeInTheDocument()
    expect(screen.getByText('אחרי (מיועד)')).toBeInTheDocument()
    expect(container.firstChild).toHaveAttribute('dir', 'rtl')
  })

  it('כותרות ותוכן חיצוניים מוצגים כטקסט בלבד', () => {
    const { container } = render(<TextDiff before={'<img src=x onerror=alert(1)>'} after={'<script>alert(1)</script>'} beforeLabel="<b>לפני</b>" afterLabel="<i>אחרי</i>" />)
    expect(container.querySelector('img, script, b, i')).toBeNull()
    expect(screen.getByText('<b>לפני</b>')).toBeInTheDocument()
    expect(screen.getByText('<i>אחרי</i>')).toBeInTheDocument()
    expect(screen.getByText('<i>אחרי</i>').nextElementSibling.textContent).toBe('<script>alert(1)</script>')
  })

  it('שומר רווחים ומדגיש תו בלתי נראה שהשתנה', () => {
    render(<TextDiff before={'מילה  א'} after={'מילה\tא'} />)
    expect(screen.getByText('לפני (במקור)').nextElementSibling.textContent).toBe('מילה  א')
    expect(screen.getByText('אחרי (מיועד)').nextElementSibling.textContent).toBe('מילה⇥א')
  })

  it('הבדל ברווחים בלבד — הודעה מפורשת בשתי התצוגות; הבדל גלוי — בלי הודעה', () => {
    const { rerender } = render(<TextDiff before="מילה  א" after="מילה א" />)
    expect(screen.getByRole('note')).toHaveTextContent('ההבדל הוא ברווחים בלבד')
    rerender(<UnifiedDiff before="מילה  א" after="מילה א" />)
    expect(screen.getByRole('note')).toHaveTextContent('ההבדל הוא ברווחים בלבד')
    rerender(<TextDiff before="היא" after="הוא" />)
    expect(screen.queryByRole('note')).toBeNull()
    rerender(<UnifiedDiff before="היא" after={null} />)
    expect(screen.queryByRole('note')).toBeNull()
  })

  it('שורה ארוכה עם תיקונים מפוזרים — רק התווים שהשתנו מסומנים חזק', () => {
    const line = (w) => Array.from({ length: 1800 }, (_, i) => (i % 200 === 100 ? `${w}${i}` : `מילה${i}`)).join(' ')
    const { container } = render(<TextDiff before={line('היא')} after={line('הוא')} />)
    expect([...container.querySelectorAll('.bg-danger-200')].map((e) => e.textContent)).toEqual(Array(9).fill('י'))
    expect([...container.querySelectorAll('.bg-success-200')].map((e) => e.textContent)).toEqual(Array(9).fill('ו'))
  })
})
