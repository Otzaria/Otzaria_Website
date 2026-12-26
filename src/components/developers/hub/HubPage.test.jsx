// עמוד השרת של כל האיסויים / כל ה-PR: אי-הגדרה, כשל טעינה, והעברת נתונים למסך.
import { describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { defaultHubState } from '@/lib/devhub/hub/urlState'
import HubPage from './HubPage'

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }), usePathname: () => '/library/developers/issues' }))
vi.mock('@/lib/devhub/serverContext', () => ({ devhubGithubContext: vi.fn() }))

const descriptor = { repo: 'otzaria', heName: 'אוצריא', area: '', technology: '', kind: 'פעיל', private: false, archived: false, fork: false, active: true, maintainers: [] }
const loaded = { kind: 'issues', descriptors: [descriptor], items: [], partial: false, reasons: [], repos: [{ repo: 'otzaria', ok: true, count: 0, truncated: false }], total: 0,
  fetchedAt: '2026-12-06T10:00:00Z', serverState: { state: 'open', includeArchived: false }, initialState: defaultHubState() }

describe('HubPage', () => {
  test('בלי טוקן בשרת: "לא מוגדר" מפורש, בלי נתוני דוגמה ובלי טעינה', async () => {
    const load = vi.fn()
    render(await HubPage({ kind: 'issues', searchParams: new URLSearchParams(), deps: { context: async () => ({ configured: false }), load } }))
    expect(screen.getByText('כל האיסויים: לא מוגדר')).toBeInTheDocument()
    expect(load).not.toHaveBeenCalled()
  })

  test('כשל בטעינה: הודעת שגיאה עם קישור ל-GitHub, בלי פרטי השגיאה', async () => {
    const ctx = { configured: true, github: {}, access: {}, config: { org: 'Otzaria' }, identity: null, session: { user: { id: 'u1' } } }
    render(await HubPage({ kind: 'prs', searchParams: new URLSearchParams(), deps: { context: async () => ctx, load: async () => { throw new Error('ghp_SECRET') } } }))
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /פתיחה ב-GitHub/ })).toHaveAttribute('href', 'https://github.com/orgs/Otzaria/pulls')
    expect(document.body.textContent).not.toContain('ghp_SECRET')
  })

  test('הצלחה: מעביר ל-loader את הארגון והפרמטרים, ומציג את המסך', async () => {
    const load = vi.fn(async () => loaded)
    const ctx = { configured: true, github: { g: 1 }, access: { a: 1 }, config: { org: 'Otzaria' }, identity: { login: 'dev-a' }, session: { user: { id: 'u1' } } }
    const searchParams = new URLSearchParams('q=x')
    const { findByText } = render(await HubPage({ kind: 'issues', searchParams, deps: { context: async () => ctx, load } }))
    expect(load).toHaveBeenCalledWith(expect.objectContaining({ org: 'Otzaria', kind: 'issues', searchParams, github: ctx.github, access: ctx.access }))
    expect(await findByText(/נטענו כל האיסויים/)).toBeInTheDocument()
  })
  test('שילוב: לשונית "שלי" וטעינה מדורגת באותה קריאה — ה-loader מקבל progressive ואת מצב הלשונית, והמסך מציג לשוניות', async () => {
    const load = vi.fn(async () => ({ ...loaded, continuation: null, totals: {}, ciRepos: [] }))
    const ctx = { configured: true, github: { g: 1 }, access: { a: 1 }, config: { org: 'Otzaria' }, identity: { login: 'dev-a' }, session: { user: { id: 'u1' } } }
    render(await HubPage({ kind: 'issues', searchParams: new URLSearchParams('q=x'), mineTab: 'done', deps: { context: async () => ctx, load, manage: { actionsEnabled: false, takeEnabled: false } } }))
    const args = load.mock.calls[0][0]
    expect(args.progressive).toBe(true)
    expect(args.searchParams.get('state')).toBe('closed')
    expect(args.searchParams.get('q')).toBe('x')
    expect(screen.getByRole('tablist', { name: 'המשימות שלי' })).toBeInTheDocument()
  })
})
