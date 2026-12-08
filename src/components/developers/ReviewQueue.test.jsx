// תור הסקירה: ברירת מחדל בלי PR אוטומטיים, סינון "הבדיקות המלאות לא רצו", ותצוגה לפי מתחזק עם סימון "לא מאושר".
import { describe, expect, test } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ReviewQueue from './ReviewQueue'

const row = (o) => ({
  repo: 'otzaria', number: 1, title: 'pr', url: 'https://github.com/Otzaria/otzaria/pull/1', author: 'dev', draft: false, base: 'dev', nonDefaultBase: false, stackedOn: null,
  automated: false, ci: 'passing', ciDidNotRun: false, failed: [], waitingOn: 'maintainer', reasons: ['לא התבקשה סקירה'], reviewDecision: null, mergeable: 'MERGEABLE',
  reviewRequested: [], reviewers: [], closes: [], labels: [], updatedAt: '2026-11-20', ageDays: 5, idleDays: 2, ...o,
})
const ROWS = [
  row({ number: 1, title: 'תיקון חיפוש', ciDidNotRun: true, reasons: ['לא התבקשה סקירה', 'CI result דולג: הבדיקות המלאות לא רצו (חסרה התווית run-ci)'] }),
  row({ number: 2, title: 'שדרוג תלות', automated: true, author: 'renovate[bot]' }),
  row({ number: 3, title: 'טיוטה', waitingOn: 'author', draft: true, closes: [{ number: 9, repo: 'otzaria' }] }),
]

describe('ReviewQueue', () => {
  test('ברירת מחדל: בלי PR אוטומטיים; קישור ישיר ל-PR ול-issue שהוא סוגר', () => {
    render(<ReviewQueue rows={ROWS} />)
    expect(screen.getByRole('status')).toHaveTextContent('2 PR')
    expect(screen.queryByText('שדרוג תלות')).toBeNull()
    expect(screen.getByRole('link', { name: /תיקון חיפוש/ })).toHaveAttribute('href', 'https://github.com/Otzaria/otzaria/pull/1')
    expect(screen.getByRole('link', { name: /סוגר/ })).toHaveAttribute('href', 'https://github.com/Otzaria/otzaria/issues/9')
  })

  test('"הבדיקות המלאות לא רצו" מסנן ל-PR שה-CI result שלו דולג', async () => {
    const user = userEvent.setup()
    render(<ReviewQueue rows={ROWS} />)
    await user.click(screen.getByRole('button', { name: /הבדיקות המלאות לא רצו/ }))
    expect(screen.getByRole('status')).toHaveTextContent('PR אחד')
    expect(screen.getByText(/CI result דולג/)).toBeInTheDocument()
  })

  test('לפי מתחזק: רק ממתינים למתחזק, משויכים למתחזק המשוער עם "לפי פעילות, לא רשמי"', async () => {
    const user = userEvent.setup()
    render(<ReviewQueue rows={ROWS} maintainersByRepo={{ otzaria: ['maint-1'] }} />)
    await user.click(screen.getByRole('radio', { name: 'לפי מתחזק' }))
    const heading = screen.getByRole('heading', { name: /maint-1/ })
    expect(within(heading).getByText('לפי פעילות, לא רשמי')).toBeInTheDocument()
    expect(screen.queryByText('טיוטה', { selector: 'a *, a' })).toBeNull()
  })
})
