// HubScreen עם הניהול הישיר ועם לשוניות "שלי": אותו מסך (בלי רכיבים כפולים), עמודת "ניהול" שפותחת את הפעולות בתוך הרשימה,
// עדכון מיידי + רענון אחרי הצלחה, לשונית "הושלמו" שדורשת טעינה מחדש מהשרת, ובלי ניהול כשהמתגים כבויים.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { makeIssue, makePr } from '@/lib/devhub/hub/testing/fixtures'
import { defaultHubState } from '@/lib/devhub/hub/urlState'
import HubScreen from './HubScreen'

const nav = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => nav, usePathname: () => '/library/developers/mine' }))

const descriptor = { repo: 'otzaria', heName: 'אוצריא', area: '', technology: '', kind: 'פעיל', private: false, archived: false, fork: false, active: true, maintainers: [] }
const issues = [
  makeIssue({ number: 1, title: 'שלי ובודדת', assignees: ['dev-a'] }),
  makeIssue({ number: 2, title: 'שלי ומשותפת', assignees: ['dev-a', 'dev-b'] }),
  makeIssue({ number: 3, title: 'של מישהו אחר', assignees: ['dev-b'] }),
  makeIssue({ number: 4, title: 'חסומה שלי', assignees: ['dev-a'], blocked: true }),
  makeIssue({ number: 5, title: 'בלי מטפל', assignees: [] }),
]
const base = {
  kind: 'issues', descriptors: [descriptor], items: issues, partial: false, reasons: [], repos: [{ repo: 'otzaria', ok: true, count: 5, truncated: false }], total: 5,
  fetchedAt: '2026-12-06T10:00:00Z', serverState: { state: 'open', includeArchived: false }, initialState: defaultHubState(), viewerLogin: 'dev-a', userId: 'u1',
}
const titles = () => within(screen.getByRole('table')).getAllByRole('button', { name: /^פרטים:/ }).map((b) => b.textContent)

beforeEach(() => { nav.replace.mockClear(); nav.refresh.mockClear(); window.localStorage.clear() })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('HubScreen: לשוניות "שלי"', () => {
  test('לשונית פתוחות: רק מה שמשויך לצופה, עם ספירות בכל לשונית וטקסט הסבר', () => {
    render(<HubScreen {...base} mineTab="open" />)
    expect(titles().sort()).toEqual(['חסומה שלי', 'שלי ובודדת', 'שלי ומשותפת'].sort())
    const tablist = screen.getByRole('tablist', { name: 'המשימות שלי' })
    expect(within(tablist).getByRole('tab', { name: /פתוחות/ })).toHaveAttribute('aria-selected', 'true')
    expect(within(tablist).getByRole('tab', { name: /משותפות/ })).toHaveTextContent('1')
    expect(within(tablist).getByRole('tab', { name: /חסומות/ })).toHaveTextContent('1')
    expect(screen.getByText('כל המשימות הפתוחות שמשויכות אליי')).toBeInTheDocument()
  })

  test('מעבר ללשונית משותפות / חסומות מסנן באותו מסך, ובלי בקשה לשרת', async () => {
    const user = userEvent.setup()
    render(<HubScreen {...base} mineTab="open" />)
    await user.click(screen.getByRole('tab', { name: /משותפות/ }))
    expect(titles()).toEqual(['שלי ומשותפת'])
    await user.click(screen.getByRole('tab', { name: /חסומות/ }))
    expect(titles()).toEqual(['חסומה שלי'])
    expect(nav.replace).not.toHaveBeenCalled()
  })

  test('לשונית הושלמו דורשת טעינה מחדש מהשרת (state=closed) ומסמנת את הלשונית בכתובת', async () => {
    const user = userEvent.setup()
    render(<HubScreen {...base} mineTab="open" />)
    expect(within(screen.getByRole('tablist')).getByRole('tab', { name: /הושלמו/ })).not.toHaveTextContent(/\d/)
    await user.click(screen.getByRole('tab', { name: /הושלמו/ }))
    await waitFor(() => expect(nav.replace).toHaveBeenCalledTimes(1))
    const href = nav.replace.mock.calls[0][0]
    expect(href).toContain('state=closed')
    expect(href).toContain('tab=done')
    expect(screen.getByText('טוען מחדש מ-GitHub…')).toBeInTheDocument()
  })

  test('בלי חשבון מקושר (אין צופה): אף שורה בלשוניות', () => {
    render(<HubScreen {...base} viewerLogin={null} mineTab="open" />)
    expect(screen.queryByRole('table')).toBeNull()
  })

  test('ה-PRs שלי: לשוניות ה-PR לפי §35, ועמודת ניהול לא מוצגת ל-PR', async () => {
    const user = userEvent.setup()
    const prs = [
      makePr({ number: 10, title: 'שכתבתי', author: 'dev-a' }),
      makePr({ number: 11, title: 'לסקירה שלי', author: 'x', requestedReviewers: ['dev-a'] }),
      makePr({ number: 12, title: 'ממתין לתיקון שלי', author: 'dev-a', waitingOn: 'author' }),
    ]
    render(<HubScreen {...base} kind="prs" items={prs} total={3} mineTab="authored" manage={{ actionsEnabled: true }} />)
    expect(screen.getByRole('tablist', { name: 'ה-PRs שלי' })).toBeInTheDocument()
    expect(titles().sort()).toEqual(['ממתין לתיקון שלי', 'שכתבתי'].sort())
    await user.click(screen.getByRole('tab', { name: /ביקשו ממני לסקור/ }))
    expect(titles()).toEqual(['לסקירה שלי'])
    expect(screen.queryByRole('columnheader', { name: 'ניהול' })).toBeNull()
  })
})

describe('HubScreen: ניהול ישיר מתוך הרשימה', () => {
  test('כשהמתגים כבויים אין עמודת ניהול', () => {
    render(<HubScreen {...base} />)
    expect(screen.queryByRole('columnheader', { name: 'ניהול' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^ניהול:/ })).toBeNull()
  })

  test('לחיצה על "ניהול" פותחת את הפעולות מתחת לשורה (aria-expanded), בלי חלונית ובלי מסך אחר', async () => {
    const user = userEvent.setup()
    render(<HubScreen {...base} manage={{ actionsEnabled: true }} />)
    const button = screen.getByRole('button', { name: 'ניהול: שלי ובודדת' })
    expect(button).toHaveAttribute('aria-expanded', 'false')
    await user.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('group', { name: 'ניהול הפריט' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
    await user.click(button)
    expect(screen.queryByRole('group', { name: 'ניהול הפריט' })).toBeNull()
  })

  test('לוח הניהול נשאר בתחום הנראה של הטבלה הרחבה (sticky בתחילת השורה) — הכפתור בקצה אחד, והלוח לא נפתח מחוץ למסך בקצה השני', async () => {
    const user = userEvent.setup()
    render(<HubScreen {...base} manage={{ actionsEnabled: true }} />)
    await user.click(screen.getByRole('button', { name: 'ניהול: שלי ובודדת' }))
    const wrapper = screen.getByRole('group', { name: 'ניהול הפריט' }).closest('td').firstElementChild
    expect(wrapper.className.split(/\s+/)).toContain('sticky')
    expect(wrapper.className.split(/\s+/)).toContain('start-0')
    expect(wrapper.className).toContain('calc(100vw')
  })

  test('פעולה מוצלחת: הפריט מתעדכן מיד בשורה, והנתונים נטענים מחדש (router.refresh)', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200, json: async () => ({ ok: true, result: 'done', done: ['נוסף'] }) })))
    render(<HubScreen {...base} items={[makeIssue({ number: 9, title: 'לשיוך', assignees: [] })]} total={1} manage={{ actionsEnabled: true }} />)
    await user.click(screen.getByRole('button', { name: 'ניהול: לשיוך' }))
    const panel = screen.getByRole('group', { name: 'ניהול הפריט' })
    await user.click(within(panel).getByRole('button', { name: /פעולת ניהול/ }))
    await user.click(screen.getByRole('option', { name: 'שינוי עדיפות' }))
    await user.click(within(panel).getByRole('button', { name: /ערך חדש/ }))
    await user.click(screen.getByRole('option', { name: 'דחוף' }))
    await user.click(within(panel).getByRole('button', { name: 'שמירה' }))
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1))
    const row = screen.getByRole('button', { name: 'פרטים: לשיוך' }).closest('tr')
    expect(within(row).getByText('דחוף')).toBeInTheDocument()
  })

  test('חלונית הפרטים כוללת את אותה לוח ניהול ("פעולות ניהול") כשהניהול דלוק', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, details: { key: 'otzaria#1', kind: 'issue', state: 'open', author: 'a', createdAt: '2026-11-01T10:00:00Z', updatedAt: '2026-11-10T10:00:00Z', body: '', bodyTruncated: false, comments: [], commentsTotal: 0, activity: [], subIssues: [], subIssuesTotal: 0, blockedBy: [], linkedPrs: [], reportLink: null } }) })))
    render(<HubScreen {...base} manage={{ actionsEnabled: true }} />)
    await user.click(screen.getByRole('button', { name: 'פרטים: שלי ובודדת' }))
    const dialog = await screen.findByRole('dialog', { name: 'שלי ובודדת' })
    expect(within(dialog).getByText('פעולות ניהול')).toBeInTheDocument()
    expect(within(dialog).getByRole('group', { name: 'ניהול הפריט' })).toBeInTheDocument()
  })
})

// שילוב בין הטעינה המדורגת (feat/hub-perf) לבין הניהול הישיר ולשוניות "שלי" (feat/hub-wired): שתי ההתנהגויות פועלות יחד באותו מסך.
describe('HubScreen: טעינה מדורגת יחד עם ניהול ישיר ולשוניות "שלי"', () => {
  const one = (extra) => makeIssue({ repo: 'otzaria', repoHe: 'אוצריא', ...extra })
  const stage1 = [one({ number: 1, title: 'שלב ראשון שלי', assignees: ['dev-a'] })]
  const late = one({ number: 2, title: 'הגיע ברקע שלי', assignees: ['dev-a'] })
  const progressive = { continuation: [{ repo: 'otzaria', cursor: 'c1', pages: 1 }], totals: { otzaria: 2 }, ciRepos: [], ciDegraded: false, capped: false, limits: { maxPages: 15, maxItems: 8000 } }
  const staged = { ...base, items: stage1, total: 1, partial: true, reasons: [{ code: 'loading-more', affectsCompleteness: true, he: 'עדיין נטענים' }], repos: [{ repo: 'otzaria', ok: true, count: 1, truncated: false }] }
  const moreBody = { ok: true, json: async () => ({ ok: true, data: { items: [late], repos: [{ repo: 'otzaria', ok: true, count: 2, truncated: false }], continuation: null, totals: { otzaria: 2 }, ciRepos: [], ci: null } }) }

  test('פריט שמגיע ברקע מופיע בלשונית "שלי", עם כפתור ניהול, והספירה מתעדכנת', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => moreBody))
    render(<HubScreen {...staged} progressive={progressive} mineTab="open" manage={{ actionsEnabled: true }} />)
    expect(titles()).toEqual(['שלב ראשון שלי'])
    await waitFor(() => expect(titles().sort()).toEqual(['הגיע ברקע שלי', 'שלב ראשון שלי'].sort()))
    expect(screen.getByRole('button', { name: 'ניהול: הגיע ברקע שלי' })).toBeInTheDocument()
  })

  test('שינוי מקומי אחרי פעולה לא נעלם כשההמשך מגיע ברקע', async () => {
    const user = userEvent.setup()
    let release
    const gate = new Promise((resolve) => { release = resolve })
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (String(url).includes('/hub/more')) { await gate; return moreBody }
      return { status: 200, json: async () => ({ ok: true, result: 'done', done: ['נוסף'] }) }
    }))
    render(<HubScreen {...staged} progressive={progressive} manage={{ actionsEnabled: true }} />)
    await user.click(screen.getByRole('button', { name: 'ניהול: שלב ראשון שלי' }))
    const panel = screen.getByRole('group', { name: 'ניהול הפריט' })
    await user.click(within(panel).getByRole('button', { name: /פעולת ניהול/ }))
    await user.click(screen.getByRole('option', { name: 'שינוי עדיפות' }))
    await user.click(within(panel).getByRole('button', { name: /ערך חדש/ }))
    await user.click(screen.getByRole('option', { name: 'דחוף' }))
    await user.click(within(panel).getByRole('button', { name: 'שמירה' }))
    const row = () => screen.getByRole('button', { name: 'פרטים: שלב ראשון שלי' }).closest('tr')
    await waitFor(() => expect(within(row()).getByText('דחוף')).toBeInTheDocument(), { timeout: 5000 })
    release()
    await waitFor(() => expect(titles()).toContain('הגיע ברקע שלי'), { timeout: 5000 })
    expect(within(row()).getByText('דחוף')).toBeInTheDocument()
  }, 30000) // תלוי עומס: בהרצה מקבילית של כל הסוויטה ברירת המחדל (5 שניות) נחצית
})
