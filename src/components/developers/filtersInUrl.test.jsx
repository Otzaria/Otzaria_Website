// המסננים של מסכי הרשימה באזור המפתחים נשמרים בכתובת: חיפוש ומסננים נקראים מהכתובת בטעינה (קישור משותף / רענון), וכל שינוי נכתב לכתובת
// במקום. ערך לא תקין בכתובת (מיון שלא קיים) מתעלמים ממנו.
import { afterEach, describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import LogReports from './LogReports'
import RepoCatalog from './RepoCatalog'
import TriageQueue from './TriageQueue'

vi.mock('next/link', () => ({ default: ({ href, prefetch, children, ...rest }) => <a href={href} {...rest}>{children}</a> }))

afterEach(() => window.history.replaceState(null, '', '/'))
const at = (url) => window.history.replaceState(null, '', url)
const params = () => new URLSearchParams(window.location.search)

const repo = (o) => ({
  repo: 'x', url: `https://github.com/Otzaria/${o.repo}`, kind: 'פעיל', area: '', heName: '', heDescription: '', descriptionSource: 'none',
  technology: '', maintenance: '', maintainersUnconfirmed: [], maintainerConfidence: 'none', hasContributing: false, newcomerFit: false, newcomerFitBasis: '', ...o,
})
const REPOS = [
  repo({ repo: 'otzaria_search_engine', heName: 'מנוע החיפוש', technology: 'Rust', area: 'חיפוש', newcomerFit: true }),
  repo({ repo: 'otzaria-library', heName: 'ספריית אוצריא', technology: 'Python', area: 'ספרייה ונתונים' }),
  repo({ repo: 'bidi', kind: 'Fork', technology: 'Dart' }),
]
const report = (o) => ({ reportId: 'r1', type: 'crash', title: 'קריסה', appVersion: '1.0', platform: 'windows', files: [{ kind: 'errorLog' }], createdAt: '2026-12-01T10:00:00Z', adminUrl: '/admin/x', ...o })

describe('מסננים בכתובת: קטלוג המאגרים', () => {
  test('חיפוש ומתג מהכתובת בטעינה — מוצג רק מה שמתאים', () => {
    at('/library/developers/repos?q=%D7%A1%D7%A4%D7%A8%D7%99%D7%99%D7%94')
    render(<RepoCatalog repos={REPOS} />)
    expect(screen.getByRole('status')).toHaveTextContent('מאגר אחד')
    expect(screen.getByRole('heading', { name: 'ספריית אוצריא' })).toBeInTheDocument()
  })

  test('הקלדה ולחיצה על שבב נכתבות לכתובת, וניקוי מסיר אותן', async () => {
    const user = userEvent.setup()
    at('/library/developers/repos')
    render(<RepoCatalog repos={REPOS} />)
    await user.click(screen.getByRole('button', { name: /הצג גם Fork/ }))
    expect(params().get('forks')).toBe('1')
    await user.click(screen.getByRole('button', { name: 'מתאים למתחילים' }))
    expect(params().get('newcomer')).toBe('1')
    await user.click(screen.getByRole('button', { name: 'מתאים למתחילים' }))
    expect(params().has('newcomer')).toBe(false)
    expect(window.location.pathname).toBe('/library/developers/repos')
  })

  test('מיון לא תקין בכתובת — מתעלמים וחוזרים לברירת המחדל', () => {
    at('/library/developers/repos?sort=__proto__')
    render(<RepoCatalog repos={REPOS} />)
    expect(screen.getByRole('status')).toHaveTextContent('2 מאגרים')
  })
})

describe('מסננים בכתובת: תורי הדיווחים', () => {
  test('דיווחים לטיפול: סוג ומצב נקראים מהכתובת', () => {
    at('/library/developers/queues/triage?type=crash')
    const rows = [report({ reportId: 'a', type: 'crash', title: 'קריסה א', bucket: 'new' }), report({ reportId: 'b', type: 'bug', title: 'תקלה ב', bucket: 'new' })]
    render(<TriageQueue rows={rows} total={2} />)
    expect(screen.getByText('קריסה א')).toBeInTheDocument()
    expect(screen.queryByText('תקלה ב')).toBeNull()
  })

  test('לוגים ואבחון: שבב סוג הקובץ נכתב לכתובת וחוזר בטעינה', async () => {
    const user = userEvent.setup()
    at('/library/developers/queues/logs')
    const rows = [report({ reportId: 'a', title: 'עם לוג', files: [{ kind: 'errorLog' }] }), report({ reportId: 'b', title: 'עם אבחון', files: [{ kind: 'diagnostics' }] })]
    const first = render(<LogReports rows={rows} total={2} />)
    const chip = screen.getAllByRole('button').find((b) => b.getAttribute('aria-pressed') === 'false')
    await user.click(chip)
    expect(params().get('kind')).toBeTruthy()
    first.unmount()
    render(<LogReports rows={rows} total={2} />)
    expect(screen.getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') === 'true')).toHaveLength(1)
  })
})
