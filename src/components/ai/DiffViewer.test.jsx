import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test } from 'vitest'
import DiffViewer, { fileKindBadge } from './DiffViewer'

const DIFF = ' a\n-b\n+B\n c\n…\n x'

const file = (over = {}) => ({ path: 'src/lib/foo.js', action: 'update', added: 1, removed: 1, diff: DIFF, ...over })

describe('DiffViewer', () => {
  test('בלי קבצים — לא מרנדר כלום', () => {
    const { container } = render(<DiffViewer files={[]} />)
    expect(container).toBeEmptyDOMElement()
  })

  test('כותרת: תג בעברית, נתיב LTR עם title, וספירה לקורא מסך', () => {
    render(<DiffViewer files={[file()]} />)
    const button = screen.getByRole('button')
    expect(within(button).getByText('עדכון')).toBeInTheDocument()
    const path = button.querySelector('[title="src/lib/foo.js"]')
    expect(path).toHaveAttribute('dir', 'ltr')
    expect(path).toHaveTextContent('src/lib/foo.js')
    expect(within(button).getByText('נוספו 1 שורות, הוסרו 1 שורות')).toBeInTheDocument()
    expect(button.querySelector('.text-success')).toHaveTextContent('+1')
    expect(button.querySelector('.text-error')).toHaveTextContent('−1')
  })

  test('עד 3 קבצים — פתוחים; הטבלה LTR עם מספרי שורה, סימן ו"נוסף:" / "הוסר:"', () => {
    render(<DiffViewer files={[file()]} />)
    const button = screen.getByRole('button')
    expect(button).toHaveAttribute('aria-expanded', 'true')
    const body = document.getElementById(button.getAttribute('aria-controls'))
    expect(body).toBeVisible()
    const table = within(body).getByRole('table')
    expect(table.closest('[dir="ltr"]')).toHaveClass('overflow-x-auto')
    const added = table.querySelector('tr[data-diff="add"]')
    expect(added).toHaveClass('bg-diff-add')
    expect(added).toHaveTextContent('נוסף: B')
    expect(added.cells[1]).toHaveTextContent('2')
    expect(added.cells[2]).toHaveAttribute('aria-hidden', 'true')
    expect(added.cells[2]).toHaveTextContent('+')
    const removed = table.querySelector('tr[data-diff="del"]')
    expect(removed).toHaveClass('bg-diff-remove')
    expect(removed).toHaveTextContent('הוסר: b')
    expect(removed.cells[0]).toHaveTextContent('2')
    expect(within(table).getByText('שורות ללא שינוי הושמטו')).toBeInTheDocument()
  })

  test('לחיצה על הכותרת מקפלת ופותחת', async () => {
    const user = userEvent.setup()
    render(<DiffViewer files={[file()]} />)
    const button = screen.getByRole('button')
    await user.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    await user.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('table')).toBeInTheDocument()
  })

  test('יותר מ-3 קבצים — סגורים; defaultExpanded עוקף', () => {
    const files = [1, 2, 3, 4].map((n) => file({ path: `f${n}.js` }))
    const { unmount } = render(<DiffViewer files={files} />)
    expect(screen.getAllByRole('button').every((b) => b.getAttribute('aria-expanded') === 'false')).toBe(true)
    unmount()
    render(<DiffViewer files={files} defaultExpanded />)
    expect(screen.getAllByRole('button').every((b) => b.getAttribute('aria-expanded') === 'true')).toBe(true)
  })

  test('truncated — הערה שההבדלים קוצרו', () => {
    render(<DiffViewer files={[file({ truncated: true })]} />)
    expect(screen.getByText('ההבדלים קוצרו — מוצג רק חלק מהשינויים')).toBeInTheDocument()
  })

  test('קובץ בלי diff (PR) — כותרת בלבד, בלי כפתור', () => {
    render(<DiffViewer files={[{ path: 'README.md', status: 'renamed', added: 0, removed: 0 }]} />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.getByText('שינוי שם')).toBeInTheDocument()
    expect(screen.getByText('README.md')).toBeInTheDocument()
  })
})

describe('fileKindBadge', () => {
  test('פעולות קומיט ומצבי PR בעברית, עם גוון', () => {
    expect(fileKindBadge({ action: 'create' })).toEqual({ label: 'קובץ חדש', tone: 'success' })
    expect(fileKindBadge({ action: 'delete' })).toEqual({ label: 'מחיקה', tone: 'error' })
    expect(fileKindBadge({ action: 'update' })).toEqual({ label: 'עדכון', tone: 'neutral' })
    expect(fileKindBadge({ status: 'added' })).toEqual({ label: 'קובץ חדש', tone: 'success' })
    expect(fileKindBadge({ status: 'removed' })).toEqual({ label: 'מחיקה', tone: 'error' })
    expect(fileKindBadge({ status: 'modified' })).toEqual({ label: 'עדכון', tone: 'neutral' })
    expect(fileKindBadge({ status: 'weird' })).toEqual({ label: 'weird', tone: 'neutral' })
    expect(fileKindBadge({})).toBeNull()
  })
})
