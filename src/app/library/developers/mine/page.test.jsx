// "שלי": בלי טוקן — "לא מוגדר"; בלי חשבון GitHub מקושר (עד מיזוג #324) — הסבר בלבד, בלי בקשה ל-GitHub;
// עם זהות (מתאם מדומה) — המשימות, ה-PR שלי והממתינים לסקירה שלי.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

const state = vi.hoisted(() => ({ identity: null, fail: null, taskFail: null, metaFailed: false }))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'u1', role: 'user' } }) }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/devhub/identity', async (orig) => ({
  ...(await orig()),
  getViewerGithubIdentity: async (user, deps) => (state.identity ? state.identity : (await orig()).getViewerGithubIdentity(user, { resolve: async () => null, ...deps })),
}))
vi.mock('@/lib/devhub/mine', () => ({
  fetchMyTasks: async () => { if (state.fail || state.taskFail) throw state.fail || state.taskFail; return { metaFailed: state.metaFailed, tasks: [{ repo: 'otzaria', number: 5, title: 'משימה שלי', url: 'https://github.com/Otzaria/otzaria/issues/5', labels: [], comments: 0 }], truncated: false } },
  fetchMyPrs: async () => { if (state.fail) throw state.fail; return {
    authored: [{ repo: 'otzaria', number: 9, title: 'PR שפתחתי', url: 'https://github.com/Otzaria/otzaria/pull/9', waitingOn: 'maintainer', ci: 'passing', reasons: ['לא התבקשה סקירה'], reviewRequested: [], closes: [] }],
    reviewing: [],
    truncated: false,
  } },
}))

import DevelopersMinePage from './page'

describe('DevelopersMinePage', () => {
  const saved = process.env.GITHUB_DEVHUB_TOKEN
  let fetchSpy
  beforeEach(() => {
    state.identity = null
    state.fail = null
    state.taskFail = null
    state.metaFailed = false
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no network in tests'))
  })
  afterEach(() => {
    if (saved === undefined) delete process.env.GITHUB_DEVHUB_TOKEN
    else process.env.GITHUB_DEVHUB_TOKEN = saved
    fetchSpy.mockRestore()
  })

  test('בלי טוקן — "לא מוגדר"', async () => {
    delete process.env.GITHUB_DEVHUB_TOKEN
    render(await DevelopersMinePage())
    expect(screen.getByRole('heading', { name: 'המשימות וה-PR שלי: לא מוגדר' })).toBeInTheDocument()
  })

  test('עם טוקן, בלי חשבון מקושר (צופה שלא קישר) — הסבר, בלי בקשה ל-GitHub ובלי שורות', async () => {
    process.env.GITHUB_DEVHUB_TOKEN = 'test-token'
    render(await DevelopersMinePage())
    expect(screen.getByRole('heading', { name: 'אין חשבון GitHub מקושר' })).toBeInTheDocument()
    expect(screen.getByText(/קשרו חשבון GitHub/)).toBeInTheDocument()
    expect(screen.queryByRole('listitem')).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test('עם זהות מקושרת — שלוש הרשימות, עם קישורים ישירים ל-GitHub', async () => {
    process.env.GITHUB_DEVHUB_TOKEN = 'test-token'
    state.identity = { id: 7, login: 'dev-a' }
    render(await DevelopersMinePage())
    expect(screen.getByRole('link', { name: /משימה שלי/ })).toHaveAttribute('href', 'https://github.com/Otzaria/otzaria/issues/5')
    expect(screen.getByRole('link', { name: /PR שפתחתי/ })).toHaveAttribute('href', 'https://github.com/Otzaria/otzaria/pull/9')
    expect(screen.getByText('אין PR שממתינים לסקירה שלך.')).toBeInTheDocument()
    expect(screen.getByText(/שלחשבון/)).toHaveTextContent('dev-a')
  })

  test('עם זהות ו-GitHub במגבלת קצב — הודעה בעברית לפי הסוג, בלי שורות', async () => {
    process.env.GITHUB_DEVHUB_TOKEN = 'test-token'
    state.identity = { id: 7, login: 'dev-a' }
    state.fail = Object.assign(new Error('rate'), { kind: 'rate-limit', resetAt: Date.now() + 60_000 })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(await DevelopersMinePage())
    expect(screen.getByRole('heading', { name: 'המשימות וה-PR שלי: הגענו למגבלת הבקשות של GitHub' })).toBeInTheDocument()
    expect(screen.queryByRole('listitem')).toBeNull()
  })
  test('metadata failure keeps assigned tasks visible and explains missing board fields', async () => {
    process.env.GITHUB_DEVHUB_TOKEN = 'test-token'
    state.identity = { id: 7, login: 'dev-a' }
    state.metaFailed = true
    render(await DevelopersMinePage())
    expect(screen.getByText(/לא הצלחנו לקרוא את לוח העבודה/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /משימה שלי/ })).toBeInTheDocument()
  })

  test('a partial rate limit shows the retry time while preserving the successful PR list', async () => {
    process.env.GITHUB_DEVHUB_TOKEN = 'test-token'
    state.identity = { id: 7, login: 'dev-a' }
    state.taskFail = Object.assign(new Error('rate'), { kind: 'rate-limit', resetAt: Date.now() + 60_000 })
    render(await DevelopersMinePage())
    expect(screen.getByText(/אפשר לנסות שוב בשעה/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /PR שפתחתי/ })).toBeInTheDocument()
  })

})
