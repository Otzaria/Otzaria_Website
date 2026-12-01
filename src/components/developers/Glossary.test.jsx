// מילון המונחים: חיפוש התחלתי מהכתובת, סינון לפי קבוצה, אזהרת אוטומציה וקישור לתווית ב-GitHub.
import { describe, expect, test } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import Glossary from './Glossary'

const TERMS = [
  { group: 'labels', groupHe: 'תוויות', en: 'run-ci', he: 'הרץ בדיקות מלאות', explanation: 'מפעיל את שער ה-CI המלא על PR.', usage: 'מתחזק מוסיף', automation: 'yes' },
  { group: 'labels', groupHe: 'תוויות', en: 'good first issue', he: 'משימה למתחילים', explanation: '', usage: '', automation: 'unknown' },
  { group: 'pr_states', groupHe: 'מצבי PR', en: 'Draft', he: 'טיוטה', explanation: 'PR שעוד לא מוכן לסקירה.', usage: '', automation: '' },
]

describe('Glossary', () => {
  test('initialQuery מסנן מיד; תווית שאוטומציה תלויה בה מסומנת, עם קישור ל-GitHub', () => {
    render(<Glossary terms={TERMS} initialQuery="run-ci" />)
    expect(screen.getByRole('status')).toHaveTextContent('מונח אחד')
    expect(screen.getByRole('heading', { name: 'הרץ בדיקות מלאות' })).toBeInTheDocument()
    expect(screen.getByText('אוטומציה תלויה בשם — לא לשנות')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /issues עם התווית/ })).toHaveAttribute('href', expect.stringContaining('label%3A%22run-ci%22'))
  })

  test('סינון לפי קבוצה (שבב דו-מצבי)', async () => {
    const user = userEvent.setup()
    render(<Glossary terms={TERMS} />)
    expect(screen.getByRole('status')).toHaveTextContent('3 מונחים')
    await user.click(screen.getByRole('button', { name: /מצבי PR/ }))
    expect(screen.getByRole('status')).toHaveTextContent('מונח אחד')
    expect(screen.getByRole('heading', { name: 'טיוטה' })).toBeInTheDocument()
  })
})
