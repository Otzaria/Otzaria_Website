import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import ApprovalCard, { approvalRisk, decidedTimeText } from './ApprovalCard'

const commitAction = (preview = {}, over = {}) => ({
  toolUseId: 'tu_1',
  name: 'github_commit_changes',
  status: 'pending',
  preview: {
    repo: 'Otzaria/otzaria-library',
    repoPrivate: false,
    branch: 'ai/fix-typo',
    newBranch: true,
    baseBranch: 'main',
    isDefaultBranch: false,
    message: 'תיקון שגיאת כתיב\n\nפירוט נוסף',
    files: [{ path: 'books/a.txt', action: 'update', added: 1, removed: 1, diff: ' a\n-b\n+c', truncated: false }],
    ...preview,
  },
  result: null,
  decidedByName: null,
  decidedAt: null,
  ...over,
})

const prAction = (preview = {}, over = {}) => ({
  toolUseId: 'tu_2',
  name: 'github_create_pull_request',
  status: 'pending',
  preview: {
    repo: 'Otzaria/otzaria-library',
    head: 'ai/fix-typo',
    base: 'main',
    title: 'תיקון שגיאות כתיב',
    body: 'תיאור קצר',
    draft: true,
    ahead: 3,
    files: [{ path: 'books/a.txt', status: 'modified', added: 2, removed: 1 }],
    ...preview,
  },
  result: null,
  decidedByName: null,
  decidedAt: null,
  ...over,
})

const approveButton = () => screen.getByRole('button', { name: 'אישור וביצוע' })
const rejectButton = () => screen.getByRole('button', { name: 'דחייה' })

describe('ApprovalCard — ממתין לאישור', () => {
  test('קומיט: כותרת, מאגר, ענף חדש, הודעה וקבצים; section עם aria-labelledby', () => {
    render(<ApprovalCard action={commitAction()} onDecide={() => {}} />)
    const section = screen.getByRole('region', { name: 'קומיט לגיטהאב' })
    expect(within(section).getByText('ממתין לאישור')).toBeInTheDocument()
    expect(within(section).getByText('Otzaria/otzaria-library')).toBeInTheDocument()
    expect(within(section).getAllByText('ai/fix-typo').length).toBeGreaterThan(0)
    expect(within(section).getByText(/ייווצר ענף חדש/)).toHaveTextContent('ייווצר ענף חדש ai/fix-typo מתוך main')
    const message = within(section).getByText(/תיקון שגיאת כתיב/)
    expect(message).toHaveAttribute('dir', 'auto')
    expect(message).toHaveClass('whitespace-pre-wrap')
    expect(within(section).getByTitle('books/a.txt')).toBeInTheDocument()
    expect(within(section).getByRole('table')).toBeInTheDocument()
    expect(within(section).getByText('כל משתמש מורשה יכול לאשר או לדחות. שליחת הודעה חדשה תדחה את הפעולה אוטומטית.')).toBeInTheDocument()
    expect(screen.queryByText(/קומיט ישיר לענף הראשי/)).not.toBeInTheDocument()
    expect(screen.queryByText('מאגר פרטי')).not.toBeInTheDocument()
  })

  test('אישור בלי סיכון — onDecide("approve") מיד', async () => {
    const user = userEvent.setup()
    const onDecide = vi.fn()
    render(<ApprovalCard action={commitAction()} onDecide={onDecide} />)
    await user.click(approveButton())
    expect(onDecide).toHaveBeenCalledExactlyOnceWith('approve')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('ענף ראשי: אזהרה בולטת, ואישור פותח חלון — onDecide רק אחרי אישור בחלון', async () => {
    const user = userEvent.setup()
    const onDecide = vi.fn()
    render(<ApprovalCard action={commitAction({ branch: 'main', newBranch: false, isDefaultBranch: true })} onDecide={onDecide} />)
    expect(screen.getByText(/קומיט ישיר לענף הראשי/)).toHaveTextContent('קומיט ישיר לענף הראשי (main)')
    await user.click(approveButton())
    expect(onDecide).not.toHaveBeenCalled()
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('לבצע קומיט ישיר לענף הראשי?')).toBeInTheDocument()
    // ביטול — לא קורה כלום
    await user.click(within(dialog).getByRole('button', { name: 'ביטול' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(onDecide).not.toHaveBeenCalled()
    // אישור בחלון — רק אז
    await user.click(approveButton())
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'אישור וביצוע' }))
    expect(onDecide).toHaveBeenCalledExactlyOnceWith('approve')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('מאגר פרטי: שבב "מאגר פרטי" ואישור דרך חלון', async () => {
    const user = userEvent.setup()
    const onDecide = vi.fn()
    render(<ApprovalCard action={commitAction({ repoPrivate: true })} onDecide={onDecide} />)
    expect(screen.getByText('מאגר פרטי')).toBeInTheDocument()
    await user.click(approveButton())
    expect(screen.getByRole('dialog')).toHaveTextContent('לבצע את הפעולה במאגר פרטי?')
    expect(onDecide).not.toHaveBeenCalled()
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'אישור וביצוע' }))
    expect(onDecide).toHaveBeenCalledExactlyOnceWith('approve')
  })

  test('דחייה — onDecide("reject") בלי חלון, גם בענף הראשי', async () => {
    const user = userEvent.setup()
    const onDecide = vi.fn()
    render(<ApprovalCard action={commitAction({ isDefaultBranch: true })} onDecide={onDecide} />)
    await user.click(rejectButton())
    expect(onDecide).toHaveBeenCalledExactlyOnceWith('reject')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('לחיצה כפולה — onDecide נקרא פעם אחת, והכפתור מציג טעינה עד שההבטחה מסתיימת', async () => {
    const user = userEvent.setup()
    let resolve
    const onDecide = vi.fn(() => new Promise((r) => { resolve = r }))
    render(<ApprovalCard action={commitAction()} onDecide={onDecide} />)
    await user.dblClick(rejectButton())
    await user.click(approveButton())
    expect(onDecide).toHaveBeenCalledTimes(1)
    expect(rejectButton()).toHaveAttribute('aria-busy', 'true')
    expect(approveButton()).toHaveAttribute('aria-disabled', 'true')
    resolve()
    await vi.waitFor(() => expect(rejectButton()).not.toHaveAttribute('aria-busy'))
    await user.click(rejectButton())
    expect(onDecide).toHaveBeenCalledTimes(2)
  })

  test('busy — שני הכפתורים מושבתים (בלי לאבד פוקוס) ולחיצה לא עושה כלום', async () => {
    const user = userEvent.setup()
    const onDecide = vi.fn()
    render(<ApprovalCard action={commitAction()} onDecide={onDecide} busy />)
    for (const b of [approveButton(), rejectButton()]) {
      expect(b).toHaveAttribute('aria-disabled', 'true')
      expect(b).not.toBeDisabled()
      await user.click(b)
    }
    expect(onDecide).not.toHaveBeenCalled()
  })

  test('disabled — הכפתורים מושבתים והסיבה מוצגת ומקושרת', () => {
    render(<ApprovalCard action={commitAction()} onDecide={() => {}} disabled disabledReason="אין לך הרשאה לאשר" />)
    expect(approveButton()).toBeDisabled()
    expect(rejectButton()).toBeDisabled()
    expect(approveButton()).toHaveAccessibleDescription('אין לך הרשאה לאשר')
  })

  test('PR: מאגר, head → base, כותרת, גוף, טיוטה, קומיטים וקבצים בלי diff', () => {
    render(<ApprovalCard action={prAction()} onDecide={() => {}} />)
    const section = screen.getByRole('region', { name: 'פתיחת Pull Request' })
    expect(within(section).getByText('ai/fix-typo → main')).toHaveAttribute('dir', 'ltr')
    expect(within(section).getByText('תיקון שגיאות כתיב')).toHaveAttribute('dir', 'auto')
    expect(within(section).getByText('תיאור קצר')).toBeInTheDocument()
    expect(within(section).getByText('טיוטה')).toBeInTheDocument()
    expect(within(section).getByText('3 קומיטים')).toBeInTheDocument()
    expect(within(section).getByTitle('books/a.txt')).toBeInTheDocument()
    expect(within(section).getByText('עדכון')).toBeInTheDocument()
    expect(within(section).queryByRole('table')).not.toBeInTheDocument()
  })

  test('PR עם גוף ארוך — מקוצר עם כפתור הרחבה', async () => {
    const user = userEvent.setup()
    render(<ApprovalCard action={prAction({ body: 'שורה\n'.repeat(30) })} onDecide={() => {}} />)
    const toggle = screen.getByRole('button', { name: /הצגת התיאור המלא/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(toggle)
    expect(screen.getByRole('button', { name: /הצגה מקוצרת/ })).toHaveAttribute('aria-expanded', 'true')
  })
})

describe('ApprovalCard — אחרי הכרעה', () => {
  test('done (קומיט): מצב, מי, sha מקוצר וקישור לקומיט; בלי כפתורי הכרעה', () => {
    render(
      <ApprovalCard
        action={commitAction({}, {
          status: 'done',
          result: { commitSha: 'abcdef1234567890', branch: 'ai/fix-typo', newBranch: true, url: 'https://github.com/Otzaria/x/commit/abcdef1' },
          decidedByName: 'משה',
          decidedAt: new Date().toISOString(),
        })}
      />
    )
    expect(screen.getByRole('region', { name: 'קומיט לגיטהאב' })).toBeInTheDocument()
    expect(screen.getByText('בוצע')).toBeInTheDocument()
    expect(screen.getByText('משה')).toBeInTheDocument()
    expect(screen.getByText(/על ידי/)).toBeInTheDocument()
    expect(screen.getByText('abcdef1')).toHaveAttribute('dir', 'ltr')
    const link = screen.getByRole('link', { name: /צפייה בקומיט/ })
    expect(link).toHaveAttribute('href', 'https://github.com/Otzaria/x/commit/abcdef1')
    expect(link).toHaveAttribute('target', '_blank')
    expect(screen.queryByRole('button', { name: 'אישור וביצוע' })).not.toBeInTheDocument()
  })

  test('done (PR): #מספר וקישור ל-Pull Request', () => {
    render(<ApprovalCard action={prAction({}, { status: 'done', result: { number: 42, url: 'https://github.com/o/r/pull/42' }, decidedByName: 'דבורה' })} />)
    expect(screen.getByText('#42')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /צפייה ב-Pull Request/ })).toHaveAttribute('href', 'https://github.com/o/r/pull/42')
  })

  test('failed — טקסט השגיאה', () => {
    render(<ApprovalCard action={commitAction({}, { status: 'failed', result: { error: 'branch protection' }, decidedByName: 'משה' })} />)
    expect(screen.getByText('נכשל')).toBeInTheDocument()
    expect(screen.getByText('branch protection')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  test('failed שנקטע / rejected אוטומטית — הסבר', () => {
    const { unmount } = render(<ApprovalCard action={commitAction({}, { status: 'failed', result: { error: 'x', interrupted: true } })} />)
    expect(screen.getByText(/לא ידוע אם השינוי נכתב/)).toBeInTheDocument()
    unmount()
    render(<ApprovalCard action={commitAction({}, { status: 'rejected', result: { autoRejected: true, note: 'n' }, decidedByName: 'משה' })} />)
    expect(screen.getByText(/נדחתה אוטומטית/)).toBeInTheDocument()
  })

  test('rejected / approved — תוויות', () => {
    const { unmount } = render(<ApprovalCard action={commitAction({}, { status: 'rejected', decidedByName: 'משה' })} />)
    expect(screen.getByText('נדחה')).toBeInTheDocument()
    unmount()
    render(<ApprovalCard action={commitAction({}, { status: 'approved' })} />)
    expect(screen.getByText('מבצע…')).toBeInTheDocument()
  })

  test('"פרטי הפעולה" סגור כברירת מחדל ונפתח לתצוגה המקדימה', async () => {
    const user = userEvent.setup()
    render(<ApprovalCard action={commitAction({}, { status: 'rejected', decidedByName: 'משה' })} />)
    const toggle = screen.getByRole('button', { name: /פרטי הפעולה/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByTitle('books/a.txt')).not.toBeInTheDocument()
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByTitle('books/a.txt')).toBeInTheDocument()
  })

  test('בלי action — כלום', () => {
    const { container } = render(<ApprovalCard action={null} />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('עזרים', () => {
  test('approvalRisk', () => {
    expect(approvalRisk(commitAction())).toEqual({ defaultBranch: false, privateRepo: false })
    expect(approvalRisk(commitAction({ isDefaultBranch: true, repoPrivate: true }))).toEqual({ defaultBranch: true, privateRepo: true })
    // isDefaultBranch רלוונטי רק לקומיט
    expect(approvalRisk(prAction({ isDefaultBranch: true }))).toEqual({ defaultBranch: false, privateRepo: false })
  })

  test('decidedTimeText — היום עם שעה, ותאריך לא תקין ריק', () => {
    const now = Date.parse('2026-12-22T12:00:00Z')
    expect(decidedTimeText('2026-12-22T10:05:00Z', now)).toBe('היום, 12:05')
    expect(decidedTimeText('2026-12-21T10:05:00Z', now)).toBe('אתמול, 12:05')
    // ישן יותר — בלי שעה
    expect(decidedTimeText('2026-12-18T10:05:00Z', now)).toBe('לפני 4 ימים')
    expect(decidedTimeText('not a date', now)).toBe('')
  })
})
