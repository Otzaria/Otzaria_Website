// "נכון ל-": היום — עם שעה (כדי שיהיה ברור כמה המידע טרי), ובכל יום אחר התאריך המלא; בלי תאריך — כלום.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { render } from '@testing-library/react'
import FetchedAt from './FetchedAt'

describe('FetchedAt', () => {
  beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-12-06T12:00:00Z') }) })
  afterEach(() => { vi.useRealTimers() })

  test('היום: השעה בשעון ישראל, ולא רק "היום"', () => {
    const { container } = render(<FetchedAt date="2026-12-06T10:05:00Z" />)
    expect(container).toHaveTextContent(/^נכון ל-12:05$/)
    expect(container.querySelector('time')).toHaveAttribute('dateTime', '2026-12-06T10:05:00.000Z')
  })

  test('יום אחר: תאריך ושעה', () => {
    const { container } = render(<FetchedAt date="2026-12-04T10:05:00Z" />)
    expect(container).toHaveTextContent('נכון ל-4 בדצמבר 2026')
    expect(container).toHaveTextContent('12:05')
  })

  test('בלי תאריך — כלום', () => {
    expect(render(<FetchedAt date={null} />).container).toBeEmptyDOMElement()
  })
})
