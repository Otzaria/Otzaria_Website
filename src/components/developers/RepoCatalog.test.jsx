// קטלוג המאגרים: חיפוש עברי, Fork מוסתרים כברירת מחדל, תגיות "לא מאושר"/"שם מוצע" וקישורים ישירים ל-GitHub.
import { afterEach, describe, expect, test } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import RepoCatalog from './RepoCatalog'

const repo = (o) => ({
  repo: 'x', url: `https://github.com/Otzaria/${o.repo}`, kind: 'פעיל', area: '', heName: '', heDescription: '', descriptionSource: 'none',
  technology: '', maintenance: '', maintainersUnconfirmed: [], maintainerConfidence: 'none', hasContributing: false, newcomerFit: false, newcomerFitBasis: '', ...o,
})
const REPOS = [
  repo({ repo: 'otzaria_search_engine', heName: 'מנוע החיפוש', heDescription: 'אינדקס וחיפוש לאוצריא.', descriptionSource: 'proposed', technology: 'Rust', area: 'חיפוש', newcomerFit: true, maintainersUnconfirmed: ['dev-a'] }),
  repo({ repo: 'otzaria-library', heName: 'ספריית אוצריא', technology: 'Python', area: 'ספרייה ונתונים' }),
  repo({ repo: 'bidi', kind: 'Fork', technology: 'Dart' }),
]

const cards = () => screen.getAllByRole('listitem').filter((li) => li.querySelector('h3'))

// המסננים נשמרים בכתובת (useUrlState), ובין בדיקות באותו קובץ הכתובת נשארת — מאפסים
afterEach(() => window.history.replaceState(null, '', '/'))

describe('RepoCatalog', () => {
  test('ברירת מחדל: בלי Fork; שם מוצע ומתחזקים "לפי פעילות, לא רשמי"; קישורים ל-GitHub בלשונית חדשה', () => {
    render(<RepoCatalog repos={REPOS} />)
    expect(screen.getByRole('status')).toHaveTextContent('2 מאגרים')
    expect(screen.queryByRole('heading', { name: 'bidi' })).toBeNull()
    const card = cards().find((li) => within(li).queryByRole('heading', { name: 'מנוע החיפוש' }))
    expect(within(card).getByText('לפי פעילות, לא רשמי')).toBeInTheDocument()
    expect(within(card).getByText('שם מוצע')).toBeInTheDocument()
    expect(within(card).getByText('(תיאור מוצע)', { exact: false })).toBeInTheDocument()
    const link = within(card).getByRole('link', { name: /^המאגר/ })
    expect(link).toHaveAttribute('href', 'https://github.com/Otzaria/otzaria_search_engine')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  test('חיפוש עברי: "חיפוש" מוצא את "מנוע החיפוש" (אות השימוש בטקסט לא מפריעה)', async () => {
    const user = userEvent.setup()
    render(<RepoCatalog repos={REPOS} />)
    await user.type(screen.getByRole('searchbox', { name: 'חיפוש מאגר' }), 'חיפוש{Enter}')
    expect(screen.getByRole('status')).toHaveTextContent('מאגר אחד')
    expect(screen.getByRole('heading', { name: 'מנוע החיפוש' })).toBeInTheDocument()
  })

  test('"הצג גם Fork" ו"מתאים למתחילים" הם מסננים דו-מצביים', async () => {
    const user = userEvent.setup()
    render(<RepoCatalog repos={REPOS} />)
    const forks = screen.getByRole('button', { name: /הצג גם Fork/ })
    expect(forks).toHaveAttribute('aria-pressed', 'false')
    await user.click(forks)
    expect(forks).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('heading', { name: 'bidi' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'מתאים למתחילים' }))
    expect(screen.getByRole('status')).toHaveTextContent('מאגר אחד')
  })

  test('בלי תוצאות: מצב ריק עם ניקוי הסינון', async () => {
    const user = userEvent.setup()
    render(<RepoCatalog repos={REPOS} />)
    await user.type(screen.getByRole('searchbox', { name: 'חיפוש מאגר' }), 'אין-כזה{Enter}')
    expect(screen.getByRole('heading', { name: 'לא נמצאו מאגרים' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /ניקוי הסינון/ }))
    expect(screen.getByRole('status')).toHaveTextContent('2 מאגרים')
  })
})
