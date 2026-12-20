// תצוגת המתחזק: האחריות תמיד מסומנת "לפי פעילות, לא רשמי"; בחירה רק מהטבלה בקטלוג; בלי טוקן — "לא מוגדר"
// בלי פנייה לרשת (והתלויות מהצילום עדיין מוצגות); עם טוקן ו-GitHub שנכשל — הודעה בעברית.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'u1', role: 'user' } }) }))
vi.mock('@/lib/devhub/identity', async (orig) => ({ ...(await orig()), getViewerGithubIdentity: async () => null }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/library/developers/maintainer' }))

import DevelopersMaintainerPage from './page'

const page = (m) => DevelopersMaintainerPage({ searchParams: Promise.resolve(m ? { m } : {}) })

describe('תצוגת מתחזק', () => {
  const saved = process.env.GITHUB_DEVHUB_TOKEN
  let fetchSpy
  beforeEach(() => {
    delete process.env.GITHUB_DEVHUB_TOKEN
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no network in tests'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    if (saved === undefined) delete process.env.GITHUB_DEVHUB_TOKEN
    else process.env.GITHUB_DEVHUB_TOKEN = saved
    vi.restoreAllMocks()
  })

  test('בלי בחירה ובלי חשבון מקושר — "בחרו מתחזק", עם הסבר שהאחריות אינה רשמית', async () => {
    render(await page())
    expect(screen.getByRole('heading', { name: 'בחרו מתחזק' })).toBeInTheDocument()
    expect(screen.getAllByText('לפי פעילות, לא רשמי').length).toBeGreaterThan(0)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test('מתחזק שאינו בטבלה — לא מוצג (אין שמות שלא מהקטלוג)', async () => {
    render(await page('someone-else'))
    expect(screen.getByRole('heading', { name: 'המתחזק לא נמצא בטבלה' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /^המאגרים של / })).toBeNull()
  })

  test('מתחזק מהטבלה בלי טוקן — מאגרים עם תווית משוערת, "לא מוגדר", ותלויות מהצילום', async () => {
    render(await page('Y-PLONI'))
    const repos = screen.getByRole('heading', { name: /^המאגרים של / })
    expect(repos).toHaveTextContent('Y-PLONI')
    expect(repos).toHaveTextContent('לפי פעילות, לא רשמי')
    expect(screen.getByRole('heading', { name: 'תצוגת מתחזק: לא מוגדר' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'תלויות בין מאגרים' })).toBeInTheDocument()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test('עם טוקן ו-GitHub לא זמין — הודעה בעברית, בלי סלים ריקים שנראים כמו "אין כלום"', async () => {
    process.env.GITHUB_DEVHUB_TOKEN = 'test-token-maintainer'
    render(await page('Y-PLONI'))
    expect(screen.getByRole('heading', { name: 'תצוגת מתחזק: GitHub אינו זמין כרגע' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /דיווחים חדשים/ })).toBeNull()
  })
})
