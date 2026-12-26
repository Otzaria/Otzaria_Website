// "המשימות שלי" ו"ה-PRs שלי" (מסך כל האיסויים / כל ה-PR עם לשוניות): בלי טוקן — "לא מוגדר"; בלי חשבון GitHub מקושר — הסבר בלבד ובלי טעינה;
// עם זהות — הלשונית נקבעת מהכתובת, ומצב הטעינה (פתוח / סגור) והמיון ההתחלי נגזרים ממנה. (מחליף את הבדיקות של מסך "שלי" הישן,
// שהציג שלוש רשימות נפרדות דרך lib/devhub/mine — עכשיו אותו מסך כמו "כל האיסויים".)
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { makeIssue, makePr } from '@/lib/devhub/hub/testing/fixtures'
import { defaultHubState } from '@/lib/devhub/hub/urlState'

const state = vi.hoisted(() => ({ identity: null, linkedId: null, load: null }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/library/developers/mine' }))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'u1', role: 'user' } }) }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/devhub/identity', () => ({ GITHUB_IDENTITY_AVAILABLE: true, getViewerGithubIdentity: async () => state.identity, getViewerGithubId: async () => state.linkedId }))
vi.mock('@/lib/devhub/hub/loader', async (importOriginal) => ({ ...(await importOriginal()), loadHubScreen: (...args) => state.load(...args) }))

import DevelopersMinePage from './page'
import DevelopersMinePrsPage from './prs/page'

const descriptor = { repo: 'otzaria', heName: 'אוצריא', area: '', technology: '', kind: 'פעיל', private: false, archived: false, fork: false, active: true, maintainers: [] }
const loaded = (kind, items, serverState = { state: 'open', includeArchived: false }) => ({
  kind, serverState, initialState: { ...defaultHubState(), filters: { ...defaultHubState().filters, state: serverState.state } }, descriptors: [descriptor], items, partial: false, reasons: [],
  repos: [{ repo: 'otzaria', ok: true, count: items.length, truncated: false }], total: items.length, fetchedAt: '2026-12-06T10:00:00Z',
})
const titles = () => within(screen.getByRole('table')).getAllByRole('button', { name: /^פרטים:/ }).map((b) => b.textContent)

// הדף מחזיר <HubPage> (רכיב שרת אסינכרוני): ממירים אותו לעץ רגיל לפני הרינדור
const resolved = async (element) => (typeof element?.type === 'function' ? element.type(element.props) : element)
const show = async (page, searchParams) => render(await resolved(await page({ searchParams: Promise.resolve(searchParams) })))

describe('המשימות שלי / ה-PRs שלי', () => {
  const saved = Object.fromEntries(['GITHUB_DEVHUB_TOKEN', 'DEVELOPER_HUB_ENABLED', 'DEVELOPER_HUB_ACTIONS_ENABLED', 'DEVELOPER_HUB_AUTOMATION_ENABLED'].map((k) => [k, process.env[k]]))
  beforeEach(() => {
    state.identity = null
    state.linkedId = null
    state.load = vi.fn(async (args) => loaded('issues', [makeIssue({ number: 1, title: 'שלי', assignees: ['dev-a'] }), makeIssue({ number: 2, title: 'של אחר', assignees: ['x'] })], { state: new URLSearchParams(args.searchParams).get('state') || 'open', includeArchived: false }))
    process.env.GITHUB_DEVHUB_TOKEN = 'test-token'
    delete process.env.DEVELOPER_HUB_ACTIONS_ENABLED
    delete process.env.DEVELOPER_HUB_AUTOMATION_ENABLED
  })
  afterEach(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v } })

  test('בלי טוקן — "לא מוגדר", בלי טעינה', async () => {
    delete process.env.GITHUB_DEVHUB_TOKEN
    await show(DevelopersMinePage, {})
    expect(screen.getByRole('heading', { name: 'המשימות שלי: לא מוגדר' })).toBeInTheDocument()
    expect(state.load).not.toHaveBeenCalled()
  })

  test('עם טוקן, בלי חשבון מקושר — הסבר לקישור החשבון, בלי טעינה ובלי שורות (גם ב-PRs)', async () => {
    await show(DevelopersMinePage, {})
    expect(screen.getByRole('heading', { name: 'אין חשבון GitHub מקושר' })).toBeInTheDocument()
    expect(screen.getByText(/קשרו חשבון GitHub באזור האישי/)).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
    await show(DevelopersMinePrsPage, {})
    expect(screen.getAllByRole('heading', { name: 'אין חשבון GitHub מקושר' })).toHaveLength(2)
    expect(state.load).not.toHaveBeenCalled()
  })

  test('חשבון מקושר ש-GitHub לא אישר כרגע (תקלה, מגבלת קצב): לא נאמר שאין קישור, אלא שהאימות נכשל', async () => {
    state.linkedId = { id: 7 }
    for (const page of [DevelopersMinePage, DevelopersMinePrsPage]) {
      const { unmount } = await show(page, {})
      expect(screen.queryByText('אין חשבון GitHub מקושר')).toBeNull()
      expect(screen.getByRole('alert')).toHaveTextContent('לא הצלחנו לאמת את חשבון ה-GitHub שלכם')
      expect(state.load).not.toHaveBeenCalled()
      unmount()
    }
  })

  test('עם זהות: לשונית ברירת מחדל "פתוחות", רק המשימות שלי, ובקשה לשרת במצב פתוח', async () => {
    state.identity = { id: 7, login: 'dev-a' }
    await show(DevelopersMinePage, {})
    expect(titles()).toEqual(['שלי'])
    expect(screen.getByRole('tab', { name: /פתוחות/ })).toHaveAttribute('aria-selected', 'true')
    expect(new URLSearchParams(state.load.mock.calls[0][0].searchParams).get('state')).toBe('open')
  })

  test('?tab=done: נטען מצב סגור מהשרת והלשונית נבחרת; לשונית לא מוכרת חוזרת לברירת המחדל', async () => {
    state.identity = { id: 7, login: 'dev-a' }
    state.load = vi.fn(async () => loaded('issues', [makeIssue({ number: 3, title: 'הושלמה', assignees: ['dev-a'], state: 'closed' })], { state: 'closed', includeArchived: false }))
    const { unmount } = await show(DevelopersMinePage, { tab: 'done' })
    expect(new URLSearchParams(state.load.mock.calls[0][0].searchParams).get('state')).toBe('closed')
    expect(screen.getByRole('tab', { name: /הושלמו/ })).toHaveAttribute('aria-selected', 'true')
    expect(titles()).toEqual(['הושלמה'])
    unmount()
    await show(DevelopersMinePage, { tab: 'nope' })
    expect(screen.getByRole('tab', { name: /פתוחות/ })).toHaveAttribute('aria-selected', 'true')
  })

  test('?tab=by-version: המיון ההתחלי לפי גרסת יעד (ללא פרמטר sort בכתובת)', async () => {
    state.identity = { id: 7, login: 'dev-a' }
    const items = [
      makeIssue({ number: 1, title: 'מאוחרת', assignees: ['dev-a'], milestone: { title: 'v2.0.0', number: 2 }, version: '2.0.0' }),
      makeIssue({ number: 2, title: 'מוקדמת', assignees: ['dev-a'], milestone: { title: 'v1.0.0', number: 1 }, version: '1.0.0' }),
    ]
    state.load = vi.fn(async () => loaded('issues', items))
    await show(DevelopersMinePage, { tab: 'by-version' })
    expect(titles()).toEqual(['מוקדמת', 'מאוחרת'])
  })

  test('ה-PRs שלי: לשוניות ה-PR, וטעינת PR', async () => {
    state.identity = { id: 7, login: 'dev-a' }
    state.load = vi.fn(async () => loaded('prs', [makePr({ number: 10, title: 'שלי', author: 'dev-a' }), makePr({ number: 11, title: 'של אחר', author: 'x' })]))
    await show(DevelopersMinePrsPage, { tab: 'authored' })
    expect(state.load.mock.calls[0][0].kind).toBe('prs')
    expect(screen.getByRole('tablist', { name: 'ה-PRs שלי' })).toBeInTheDocument()
    expect(titles()).toEqual(['שלי'])
  })

  test('מתג הניהול הישיר נקרא מהשרת: כבוי כברירת מחדל — אין עמודת ניהול; דלוק — יש', async () => {
    state.identity = { id: 7, login: 'dev-a' }
    const { unmount } = await show(DevelopersMinePage, {})
    expect(screen.queryByRole('columnheader', { name: 'ניהול' })).toBeNull()
    unmount()
    process.env.DEVELOPER_HUB_ENABLED = '1'
    process.env.DEVELOPER_HUB_ACTIONS_ENABLED = '1'
    await show(DevelopersMinePage, {})
    expect(screen.getByRole('columnheader', { name: 'ניהול' })).toBeInTheDocument()
  })
})
