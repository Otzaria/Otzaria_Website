// מסך כל האיסויים / כל ה-PR: רינדור, שלמות הרשימה, סינון ומיון, כתובת בלי שם מאגר פרטי, טעינה מחדש רק כשצריך, וחלונית פרטים עצלה.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { makeIssue, makePr } from '@/lib/devhub/hub/testing/fixtures'
import { defaultHubState } from '@/lib/devhub/hub/urlState'
import HubScreen from './HubScreen'

const replace = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }), usePathname: () => '/library/developers/issues' }))

const repo = (name, extra = {}) => ({ repo: name, heName: '', area: '', technology: '', kind: 'פעיל', private: false, archived: false, fork: false, active: true, maintainers: [], ...extra })
const descriptors = [repo('otzaria', { heName: 'אוצריא' }), repo('Otzaria_Website', { heName: 'האתר' }), repo('secret-repo', { private: true, heName: 'מאגר סודי' })]
const issues = [
  makeIssue({ repo: 'otzaria', repoHe: 'אוצריא', number: 1, title: 'באג בחיפוש', assignees: ['dev-a'], priority: 'P1' }),
  makeIssue({ repo: 'otzaria', repoHe: 'אוצריא', number: 2, title: 'שיפור הדפסה', assignees: [] }),
  makeIssue({ repo: 'Otzaria_Website', repoHe: 'האתר', number: 3, title: 'עמוד הבית', assignees: [] }),
]
const base = {
  kind: 'issues', descriptors, items: issues, partial: false, reasons: [], repos: descriptors.map((d) => ({ repo: d.repo, ok: true, count: 1, truncated: false })),
  total: issues.length, fetchedAt: '2026-12-06T10:00:00Z', serverState: { state: 'open', includeArchived: false }, initialState: defaultHubState(), viewerLogin: 'dev-a', userId: 'u1',
}
// בקשות הנתונים בלבד: טעינת ההעדפות מהחשבון (/hub/prefs) היא בקשה נפרדת שנבדקת ב-HubScreenPrefs.test.jsx ו-useHubPrefs.test.jsx
const dataCalls = (m) => m.mock.calls.filter(([url]) => !String(url).includes('/hub/prefs'))
const titles = () => within(screen.getByRole('table')).getAllByRole('button', { name: /^פרטים:/ }).map((b) => b.textContent)

beforeEach(() => { replace.mockClear(); window.localStorage.clear() })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('HubScreen', () => {
  test('מציג את הפריטים בטבלה ואת ספירת התוצאות', () => {
    render(<HubScreen {...base} />)
    expect(titles()).toHaveLength(3)
    expect(screen.getByText(/מוצגים 3 מתוך 3 איסויים/)).toBeInTheDocument()
  })

  test('רשימה שלמה: שורת אישור שקטה, בלי אזהרה', () => {
    render(<HubScreen {...base} />)
    expect(screen.getByText(/נטענו כל האיסויים של 3 מאגרים/)).toBeInTheDocument()
    expect(screen.queryByText(/הרשימה חלקית/)).not.toBeInTheDocument()
  })

  test('רשימה חלקית: אזהרה בולטת עם הסיבה, ולא "נטענו כל"', () => {
    const reasons = [{ code: 'truncated', affectsCompleteness: true, he: 'במאגר otzaria יש יותר פריטים ממה שנטען.' }]
    render(<HubScreen {...base} partial reasons={reasons} />)
    expect(screen.getByRole('alert')).toHaveTextContent('הרשימה חלקית')
    expect(screen.getByRole('alert')).toHaveTextContent('במאגר otzaria יש יותר פריטים')
    expect(screen.queryByText(/נטענו כל/)).not.toBeInTheDocument()
  })

  test('פריט ממאגר שאינו במתארים (שהצופה לא רשאי לראות) לא מוצג גם אם הגיע', () => {
    const leaked = makeIssue({ repo: 'hidden-private', repoHe: 'חסוי', number: 9, title: 'פריט מאגר חסוי' })
    render(<HubScreen {...base} items={[...issues, leaked]} />)
    expect(screen.queryByText('פריט מאגר חסוי')).not.toBeInTheDocument()
    expect(titles()).toHaveLength(3)
  })

  test('מסנן מהיר "ללא מטפל" מצמצם את הרשימה', async () => {
    const user = userEvent.setup()
    render(<HubScreen {...base} />)
    await user.click(screen.getByRole('button', { name: 'ללא מטפל' }))
    expect(titles().sort()).toEqual(['עמוד הבית', 'שיפור הדפסה'].sort())
  })

  test('לחיצה על כותרת עמודה ממיינת, ו-aria-sort מתעדכן', async () => {
    const user = userEvent.setup()
    render(<HubScreen {...base} />)
    await user.click(screen.getByRole('button', { name: /^כותרת/ }))
    expect(screen.getByRole('columnheader', { name: /כותרת/ })).toHaveAttribute('aria-sort', 'ascending')
    const asc = titles()
    await user.click(screen.getByRole('button', { name: /^כותרת/ }))
    expect(screen.getByRole('columnheader', { name: /כותרת/ })).toHaveAttribute('aria-sort', 'descending')
    expect(titles()).toEqual([...asc].reverse())
  })

  test('הכתובת מתעדכנת במקום, בלי שם של מאגר פרטי ובלי router.replace', async () => {
    const user = userEvent.setup()
    const spy = vi.spyOn(window.history, 'replaceState')
    const initialState = { ...defaultHubState(), scope: { ...defaultHubState().scope, mode: 'repos', repos: ['otzaria', 'secret-repo'] } }
    render(<HubScreen {...base} initialState={initialState} />)
    await user.click(screen.getByRole('button', { name: 'ללא מטפל' }))
    const href = String(spy.mock.calls.at(-1)[2])
    expect(href).toContain('repos=otzaria')
    expect(href).toContain('noassignee=1')
    expect(href).not.toContain('secret')
    expect(replace).not.toHaveBeenCalled()
  })

  test('"כולל מאגרים ארכיוניים" דורש טעינה מחדש מהשרת (router.replace) ומציג מצב טעינה', async () => {
    const user = userEvent.setup()
    render(<HubScreen {...base} />)
    await user.click(screen.getByRole('button', { name: /מאגרים: / }))
    await user.click(screen.getByRole('checkbox', { name: 'כולל מאגרים ארכיוניים' }))
    expect(replace).toHaveBeenCalledTimes(1)
    expect(replace.mock.calls[0][0]).toBe('/library/developers/issues?archived=1')
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByText('טוען מחדש מ-GitHub…')).toBeInTheDocument()
  })

  test('חלונית הפרטים: אין בקשת פרטים בטעינה הראשונה; נשלחת רק בפתיחת פריט, ומציגה טקסט גולמי', async () => {
    const user = userEvent.setup()
    const details = { key: 'otzaria#1', kind: 'issue', state: 'open', author: 'reporter', createdAt: '2026-11-01T10:00:00Z', updatedAt: '2026-11-10T10:00:00Z',
      body: '<img src=x onerror=alert(1)> **טקסט**', bodyTruncated: false, comments: [], commentsTotal: 0, activity: [], subIssues: [], subIssuesTotal: 0, blockedBy: [], linkedPrs: [], reportLink: null }
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, details }) }))
    vi.stubGlobal('fetch', fetchMock)
    render(<HubScreen {...base} />)
    expect(dataCalls(fetchMock)).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: 'פרטים: באג בחיפוש' }))
    const dialog = await screen.findByRole('dialog', { name: 'באג בחיפוש' })
    expect(dataCalls(fetchMock)).toHaveLength(1)
    expect(String(dataCalls(fetchMock)[0][0])).toBe('/api/developers/hub/item?kind=issue&repo=otzaria&number=1')
    expect(await within(dialog).findByText(/onerror=alert\(1\)/)).toBeInTheDocument()
    expect(dialog.querySelector('img')).toBeNull()
  })

  test('מסך PR: עמודות ה-PR ו"נטענו כל ה-PR"', () => {
    const prs = [makePr({ repo: 'otzaria', repoHe: 'אוצריא', number: 10, title: 'תיקון חיפוש', ci: 'failing' })]
    render(<HubScreen {...base} kind="prs" items={prs} total={1} />)
    expect(screen.getByRole('columnheader', { name: /CI|בדיקות/ })).toBeInTheDocument()
    expect(screen.getByText(/נטענו כל ה-PR/)).toBeInTheDocument()
  })

  test('בלי מאגרים נראים: מצב ריק מפורש', () => {
    render(<HubScreen {...base} descriptors={[]} items={[]} repos={[]} total={0} />)
    expect(screen.getByText('אין מאגרים להצגה')).toBeInTheDocument()
  })

  test('צפיפות נשמרת בהעדפות האישיות של המשתמש בלבד', async () => {
    const user = userEvent.setup()
    render(<HubScreen {...base} />)
    await user.click(screen.getByRole('radio', { name: /מורחב/ }))
    const keys = Object.keys(window.localStorage)
    expect(keys).toEqual(['devhub.hub.prefs.v1:u1'])
    expect(JSON.parse(window.localStorage.getItem(keys[0])).density).toBe('expanded')
  })
})

describe('HubScreen — טעינה מדורגת (§44)', () => {
  const stage1 = [makeIssue({ repo: 'otzaria', repoHe: 'אוצריא', number: 1, title: 'שלב ראשון' })]
  const progressive = (over = {}) => ({ continuation: [{ repo: 'otzaria', cursor: 'c1', pages: 1 }], totals: { otzaria: 2 }, ciRepos: [], ciDegraded: false, capped: false, limits: { maxPages: 15, maxItems: 8000 }, ...over })
  const staged = (extra = {}) => ({ ...base, items: stage1, total: 1, partial: true, reasons: [{ code: 'loading-more', affectsCompleteness: true, he: 'עדיין נטענים' }], repos: [{ repo: 'otzaria', ok: true, count: 1, truncated: false }], ...extra })
  const more = (data, ok = true) => vi.fn(async () => ({ ok, status: ok ? 200 : 502, json: async () => ({ ok, data }) }))

  test('בזמן הטעינה: הודעה "עדיין נטענת" (לא "נטענו כל" ולא אזהרת כשל); אחרי ההמשך — "נטענו כל", עם הפריט שהגיע ברקע', async () => {
    const fetchMock = more({ items: [makeIssue({ repo: 'otzaria', repoHe: 'אוצריא', number: 2, title: 'הגיע ברקע' })], repos: [{ repo: 'otzaria', ok: true, count: 1, truncated: false }], continuation: null, totals: { otzaria: 2 }, ciRepos: [], ci: null })
    vi.stubGlobal('fetch', fetchMock)
    render(<HubScreen {...staged()} progressive={progressive()} />)
    expect(screen.getByText('הרשימה עדיין נטענת')).toBeInTheDocument()
    expect(screen.queryByText(/נטענו כל/)).not.toBeInTheDocument()
    expect(screen.queryByText(/הרשימה חלקית, לא כל/)).not.toBeInTheDocument()
    expect(screen.getByText(/עוד פריטים נטענים ברקע/)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByText(/נטענו כל האיסויים/)).toBeInTheDocument())
    expect(titles().sort()).toEqual(['הגיע ברקע', 'שלב ראשון'].sort())
    expect(screen.queryByText('הרשימה עדיין נטענת')).not.toBeInTheDocument()
    expect(dataCalls(fetchMock)).toHaveLength(1)
  })

  test('כשל בהמשך: אזהרת "הרשימה חלקית" עם הסבר, ומה שנטען נשאר; לא "נטענו כל"', async () => {
    vi.stubGlobal('fetch', more({}, false))
    render(<HubScreen {...staged()} progressive={progressive()} />)
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('הרשימה חלקית'))
    expect(screen.getByRole('alert')).toHaveTextContent('הטעינה ברקע של שאר הפריטים נכשלה')
    expect(screen.queryByText(/נטענו כל/)).not.toBeInTheDocument()
    expect(titles()).toEqual(['שלב ראשון'])
  })

  test('זמן העדכון האחרון מוצג גם כשהרשימה חלקית', () => {
    const reasons = [{ code: 'truncated', affectsCompleteness: true, he: 'במאגר otzaria יש יותר פריטים ממה שנטען.' }]
    render(<HubScreen {...base} partial reasons={reasons} />)
    expect(screen.getByRole('alert')).toHaveTextContent(/נכון ל/)
  })

  test('סגירת המסך מבטלת את בקשת ההמשך שבדרך', async () => {
    let signal
    vi.stubGlobal('fetch', vi.fn((_u, init) => { signal = init.signal; return new Promise(() => {}) }))
    const { unmount } = render(<HubScreen {...staged()} progressive={progressive()} />)
    await waitFor(() => expect(signal).toBeDefined())
    unmount()
    expect(signal.aborted).toBe(true)
  })

  describe('מאגרים בבחירה שאינם נסרקים (Fork, ארכיוני)', () => {
    const more = [...descriptors, repo('dart-xml', { kind: 'Fork', fork: true, active: false }), repo('old-tool', { archived: true, active: false })]
    const state = (repos) => ({ ...defaultHubState(), scope: { ...defaultHubState().scope, ...(repos ? { mode: 'repos', repos } : {}) } })

    test('נבחר רק מאגר Fork: נאמר שהוא אינו נסרק, עם קישור לרשימה שלו ב-GitHub, ולא "אין איסויים"', () => {
      render(<HubScreen {...base} descriptors={more} initialState={state(['dart-xml'])} />)
      expect(screen.getByText('המאגרים שנבחרו אינם נסרקים')).toBeInTheDocument()
      expect(screen.queryByText('אין איסויים שמתאימים לבחירה.')).toBeNull()
      expect(screen.getByRole('link', { name: /dart-xml/ })).toHaveAttribute('href', 'https://github.com/Otzaria/dart-xml/issues')
    })

    test('בחירה מעורבת: הפריטים מוצגים, ולצדם כמה מאגרים לא נסרקו ולמה', () => {
      render(<HubScreen {...base} descriptors={more} initialState={state(['otzaria', 'dart-xml', 'old-tool'])} />)
      expect(titles()).toHaveLength(2)
      expect(screen.getByText('2 מאגרים בבחירה אינם נסרקים')).toBeInTheDocument()
      expect(screen.getByText(/מאגרי Fork/)).toBeInTheDocument()
      expect(screen.getByText(/כולל מאגרים ארכיוניים/, { selector: 'li *, li' })).toBeInTheDocument()
    })

    test('כל המאגרים בבחירה נסרקו — אין הודעה; מאגר שנכשל מדווח באזהרת החלקיות ולא כאן', () => {
      render(<HubScreen {...base} repos={base.repos.map((r, i) => (i ? r : { ...r, ok: false }))} />)
      expect(screen.queryByText(/אינם נסרקים|אינו נסרק/)).toBeNull()
    })
  })
})
