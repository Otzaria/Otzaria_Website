// HubScreen עם העדפות בחשבון: צפיפות וברירת מחדל אישית (מאגרים + מסננים + מיון) מהחשבון, שמירה כברירת מחדל, ושמירה לא נחשפת:
// מאגר פרטי שנשמר בברירת המחדל ושהצופה לא רואה — לא מופיע ולא נספר.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { makeIssue } from '@/lib/devhub/hub/testing/fixtures'
import { defaultPrefs } from '@/lib/devhub/hub/views'
import { defaultHubState } from '@/lib/devhub/hub/urlState'
import HubScreen from './HubScreen'

const nav = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => nav, usePathname: () => '/library/developers/issues' }))

const d = (repo) => ({ repo, heName: repo, area: '', technology: '', kind: 'פעיל', private: false, archived: false, fork: false, active: true, maintainers: [] })
const issues = [makeIssue({ number: 1, title: 'באג באוצריא', repo: 'otzaria' }), makeIssue({ number: 2, title: 'משימה בספרייה', repo: 'library' })]
const base = {
  kind: 'issues', descriptors: [d('otzaria'), d('library')], items: issues, partial: false, reasons: [], repos: [{ repo: 'otzaria', ok: true, count: 1, truncated: false }, { repo: 'library', ok: true, count: 1, truncated: false }], total: 2,
  fetchedAt: '2026-12-06T10:00:00Z', serverState: { state: 'open', includeArchived: false }, initialState: defaultHubState(), viewerLogin: 'dev-a', userId: 'u1',
}
const titles = () => screen.queryAllByRole('button', { name: /^פרטים:/ }).map((b) => b.textContent)
const server = (prefs, rev = 2) => vi.fn((url, init = {}) => {
  if (init.method === 'PUT') return Promise.resolve({ status: 200, json: async () => ({ ok: true, prefs: JSON.parse(init.body).prefs, rev: rev + 1 }) })
  return Promise.resolve({ status: 200, json: async () => ({ ok: true, prefs, rev }) })
})

beforeEach(() => { nav.replace.mockClear(); window.localStorage.clear(); window.history.replaceState(null, '', '/library/developers/issues') })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

// רינדור מסך מלא (טבלה, בוררים) איטי במכונה עמוסה (ריצה מקבילית של כל הסוויטה): זמן קצוב נדיב, בלי להחליש אף בדיקה
describe('HubScreen: העדפות מהחשבון', { timeout: 30_000 }, () => {
  test('ברירת המחדל מהחשבון מוחלת פעם אחת כשהכתובת ריקה: רק המאגר השמור', async () => {
    vi.stubGlobal('fetch', server({ ...defaultPrefs(), defaults: { issues: { scope: { mode: 'repos', repos: ['otzaria'] } }, prs: null } }))
    render(<HubScreen {...base} />)
    await waitFor(() => expect(titles()).toEqual(['באג באוצריא']), { timeout: 15_000 })
  })

  test('כתובת עם פרמטרים מנצחת את ברירת המחדל', async () => {
    window.history.replaceState(null, '', '/library/developers/issues?repos=library')
    vi.stubGlobal('fetch', server({ ...defaultPrefs(), defaults: { issues: { scope: { mode: 'repos', repos: ['otzaria'] } }, prs: null } }))
    render(<HubScreen {...base} initialState={{ ...defaultHubState(), scope: { ...defaultHubState().scope, mode: 'repos', repos: ['library'] } }} />)
    await waitFor(() => expect(titles()).toEqual(['משימה בספרייה']), { timeout: 15_000 })
  })

  test('מאגר שנשמר בברירת המחדל ושהצופה לא רואה (לא בין המתארים) לא מופיע ולא מחזיר פריטים', async () => {
    vi.stubGlobal('fetch', server({ ...defaultPrefs(), defaults: { issues: { scope: { mode: 'repos', repos: ['secret-private'] } }, prs: null } }))
    render(<HubScreen {...base} />)
    await waitFor(() => expect(screen.getByText('לא נבחרו מאגרים')).toBeInTheDocument(), { timeout: 15_000 })
    expect(screen.queryByText(/secret-private/)).toBeNull()
    expect(titles()).toEqual([])
  })

  test('"שמירה כברירת מחדל שלי" שולחת לחשבון את המאגרים, המסננים והמיון; "ניקוי" מוחק', async () => {
    const fetchMock = server(defaultPrefs())
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    render(<HubScreen {...base} />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'שמירה כברירת מחדל שלי' })).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'שמירה כברירת מחדל שלי' }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([, i]) => i?.method === 'PUT')).toBe(true), { timeout: 3000 })
    const put = JSON.parse(fetchMock.mock.calls.find(([, i]) => i?.method === 'PUT')[1].body)
    expect(put.rev).toBe(2)
    expect(Object.keys(put.prefs.defaults.issues).sort()).toEqual(['filters', 'scope', 'sort'])
    await user.click(screen.getByRole('button', { name: 'ניקוי ברירת המחדל' }))
    expect(screen.queryByRole('button', { name: 'ניקוי ברירת המחדל' })).toBeNull()
  })
})
