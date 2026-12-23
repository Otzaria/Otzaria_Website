// דף הבית של מרכז העבודה: שש הספירות עם קישורים, שם נגיש מלא, "לא זמין" במילים (לא 0, לא צבע), אזהרת חלקיות, ומעבר למסכים.
import { describe, expect, test } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { makeIssue, makePr } from '@/lib/devhub/hub/testing/fixtures'
import { buildOverview } from '@/lib/devhub/hub/overview'
import HubOverview from './HubOverview'

const sections = [{ id: 'issues', href: '/library/developers/issues', label: 'כל האיסויים', icon: 'list_alt' }, { id: 'prs', href: '/library/developers/prs', label: 'כל ה-PR', icon: 'merge' }]
const data = () => buildOverview({
  issues: [makeIssue({ number: 1, status: 'ממתין לסיווג' }), makeIssue({ number: 2, status: 'מוכן לטיפול' }), makeIssue({ number: 3, status: 'מוכן לטיפול', assignees: ['dev-a'], waitingOn: 'none' })],
  prs: [makePr({ number: 10, waitingOn: 'reviewer' }), makePr({ number: 11, ci: 'failing', waitingOn: 'author' }), makePr({ number: 12, mergeable: 'CONFLICTING', waitingOn: 'author' })],
  viewerLogin: 'dev-a',
})

describe('HubOverview', () => {
  test('שש מדדים, כל אחד קישור אחד עם שם נגיש מלא ומספר כתוב', () => {
    render(<HubOverview overview={data()} sections={sections} />)
    const grid = screen.getByRole('region', { name: 'תמונת מצב' })
    const links = within(grid).getAllByRole('link')
    expect(links).toHaveLength(6)
    const link = (name) => within(grid).getByRole('link', { name: new RegExp(`^${name}:`) })
    expect(link('ממתינים לסיווג')).toHaveAttribute('aria-label', expect.stringContaining('ממתינים לסיווג: 1.'))
    expect(link('משימות פנויות')).toHaveAttribute('href', '/library/developers/free-tasks')
    expect(link('ממתינים לסקירה')).toHaveAttribute('aria-label', expect.stringContaining('ממתינים לסקירה: 1.'))
    expect(link('בדיקות נכשלות')).toHaveAttribute('href', '/library/developers/prs?ci=failing&prstate=open')
    expect(link('עם התנגשות מיזוג')).toHaveAttribute('aria-label', expect.stringContaining('עם התנגשות מיזוג: 1.'))
    expect(link('ממתינים לי')).toHaveAttribute('href', '/library/developers/mine?tab=awaiting')
  })

  test('בלי חשבון מקושר: "ממתינים לי" אומר "לא זמין" במילים עם הסבר, ולא 0', () => {
    render(<HubOverview overview={buildOverview({ issues: [makeIssue()], prs: [], viewerLogin: null })} sections={sections} />)
    const link = screen.getByRole('link', { name: /^ממתינים לי:/ })
    expect(link).toHaveAttribute('aria-label', expect.stringContaining('ממתינים לי: לא זמין.'))
    expect(link).toHaveTextContent('לא זמין')
    expect(link).toHaveTextContent('דורש חשבון GitHub מקושר')
  })

  test('נתונים חלקיים: אזהרה בולטת עם הסיבות', () => {
    render(<HubOverview overview={{ ...data(), partial: true }} sections={sections} reasons={[{ code: 'truncated', he: 'במאגר otzaria יש יותר פריטים ממה שנטען.' }]} />)
    expect(screen.getByRole('alert')).toHaveTextContent('הנתונים חלקיים')
    expect(screen.getByRole('alert')).toHaveTextContent('במאגר otzaria יש יותר פריטים')
  })

  test('מעבר למסכים: קישורים בעברית לכל מסך שהועבר, ואזור עם שם', () => {
    render(<HubOverview overview={data()} sections={sections} />)
    const nav = screen.getByRole('region', { name: 'מעבר למסכים' })
    expect(within(nav).getByRole('link', { name: 'כל האיסויים' })).toHaveAttribute('href', '/library/developers/issues')
    expect(within(nav).getByRole('link', { name: 'כל ה-PR' })).toHaveAttribute('href', '/library/developers/prs')
  })

  test('הטקסט הגלוי של אריח כלול בשם הנגיש (WCAG 2.5.3): יש רווח בין הכותרת, המספר וההסבר', () => {
    render(<HubOverview overview={data()} sections={sections} />)
    const link = screen.getByRole('link', { name: /^ממתינים לסיווג:/ })
    expect(link.textContent).toContain('ממתינים לסיווג 1 איסויים פתוחים')
  })
})
