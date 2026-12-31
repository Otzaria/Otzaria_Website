// דף הבית של מרכז העבודה: בלי טוקן — "לא מוגדר"; כשל מלא — שגיאה בלי פרטים; כשל חלקי (סוג אחד) — "לא זמין" ולא 0; הצלחה — ספירות וקישורים.
import { afterEach, describe, expect, test, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { makeIssue, makePr } from '@/lib/devhub/hub/testing/fixtures'

vi.mock('next/navigation', () => ({ usePathname: () => '/library/developers/hub', useRouter: () => ({ replace: vi.fn() }) }))
vi.mock('@/lib/devhub/serverContext', () => ({ devhubGithubContext: vi.fn() }))

vi.mock('@/lib/devhub/automation/serverStore', () => ({ getAutomationStore: () => ({ get: async () => null }) }))

import DevelopersHubPage from './page'

const ctx = { configured: true, github: {}, access: {}, config: { org: 'Otzaria' }, identity: { login: 'dev-a' }, session: { user: { id: 'u1', role: 'developer' } } }
const data = (items) => ({ items, partial: false, reasons: [], fetchedAt: '2026-12-06T10:00:00Z' })
const issues = data([makeIssue({ number: 1, status: 'ממתין לסיווג' }), makeIssue({ number: 2, status: 'מוכן לטיפול' })])
const prs = data([makePr({ number: 10, waitingOn: 'reviewer' }), makePr({ number: 11, ci: 'failing', waitingOn: 'author' })])
const loadBy = (map) => async ({ kind }) => { const v = map[kind]; if (v instanceof Error) throw v; return v }
const link = (name) => screen.getByRole('link', { name: new RegExp(`^${name}:`) })

afterEach(() => vi.restoreAllMocks())

describe('DevelopersHubPage', () => {
  test('בלי טוקן בשרת: "לא מוגדר" ובלי טעינה', async () => {
    const load = vi.fn()
    render(await DevelopersHubPage({ deps: { context: async () => ({ configured: false }), load } }))
    expect(screen.getByText('מרכז העבודה: לא מוגדר')).toBeInTheDocument()
    expect(load).not.toHaveBeenCalled()
  })

  test('הצלחה: ספירות אמיתיות, קישורים למסכים, ומעבר למסכים בלי הלשונית של עצמו', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(await DevelopersHubPage({ deps: { context: async () => ctx, load: loadBy({ issues, prs }) } }))
    expect(link('ממתינים לסיווג')).toHaveAttribute('aria-label', expect.stringContaining('ממתינים לסיווג: 1.'))
    expect(link('בדיקות נכשלות')).toHaveAttribute('aria-label', expect.stringContaining('בדיקות נכשלות: 1.'))
    expect(link('ממתינים לסקירה')).toHaveAttribute('aria-label', expect.stringContaining('ממתינים לסקירה: 1.'))
    const nav = screen.getByRole('region', { name: 'מעבר למסכים' })
    expect(within(nav).getByRole('link', { name: 'כל האיסויים' })).toBeInTheDocument()
    expect(within(nav).getByRole('link', { name: 'המשימות שלי' })).toBeInTheDocument()
    expect(within(nav).queryByRole('link', { name: 'מרכז העבודה' })).toBeNull()
    expect(within(nav).queryByRole('link', { name: 'משימות פנויות' })).toBeNull() // המתג כבוי
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('נכשלה טעינת ה-PR בלבד: המדדים התלויים בהם "לא זמין", אזהרה על נתונים חלקיים, והאיסויים נשארים', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(await DevelopersHubPage({ deps: { context: async () => ctx, load: loadBy({ issues, prs: new Error('ghp_SECRET') }) } }))
    expect(link('ממתינים לסקירה')).toHaveAttribute('aria-label', expect.stringContaining('ממתינים לסקירה: לא זמין.'))
    expect(link('ממתינים לסיווג')).toHaveAttribute('aria-label', expect.stringContaining('ממתינים לסיווג: 1.'))
    expect(screen.getByRole('alert')).toHaveTextContent('טעינת ה-PR נכשלה')
    expect(document.body.textContent).not.toContain('ghp_SECRET')
  })

  test('נכשלו שתי הטעינות: הודעת שגיאה עם קישור ל-GitHub, בלי פרטי השגיאה', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(await DevelopersHubPage({ deps: { context: async () => ctx, load: loadBy({ issues: new Error('ghp_SECRET'), prs: new Error('ghp_SECRET') }) } }))
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /פתיחה ב-GitHub/ })).toHaveAttribute('href', 'https://github.com/orgs/Otzaria')
    expect(document.body.textContent).not.toContain('ghp_SECRET')
  })
})
