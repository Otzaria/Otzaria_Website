// משימות פתוחות: בלי GITHUB_DEVHUB_TOKEN — "לא מוגדר" מפורש, בלי שום בקשה ל-GitHub ובלי נתוני דוגמה.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'u1', role: 'user' } }) }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))

import DevelopersTasksPage from './page'
import DevelopersReviewsPage from '../reviews/page'

describe('לשוניות GitHub בלי טוקן', () => {
  const saved = process.env.GITHUB_DEVHUB_TOKEN
  let fetchSpy
  beforeEach(() => {
    delete process.env.GITHUB_DEVHUB_TOKEN
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no network in tests'))
  })
  afterEach(() => {
    if (saved === undefined) delete process.env.GITHUB_DEVHUB_TOKEN
    else process.env.GITHUB_DEVHUB_TOKEN = saved
    fetchSpy.mockRestore()
  })

  test.each([
    ['משימות פתוחות', DevelopersTasksPage],
    ['תור הסקירה', DevelopersReviewsPage],
  ])('%s — "לא מוגדר"', async (section, Page) => {
    render(await Page())
    expect(screen.getByRole('heading', { name: `${section}: לא מוגדר` })).toBeInTheDocument()
    expect(screen.getByText('GITHUB_DEVHUB_TOKEN')).toBeInTheDocument()
    expect(screen.queryByRole('listitem')).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test('עם טוקן אבל GitHub נכשל — הודעת שגיאה, לא קריסה ולא שורות', async () => {
    process.env.GITHUB_DEVHUB_TOKEN = 'test-token'
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(await DevelopersTasksPage())
    expect(screen.getByRole('heading', { name: 'משימות פתוחות: הטעינה מ-GitHub נכשלה' })).toBeInTheDocument()
    expect(fetchSpy).toHaveBeenCalled()
    expect(String(fetchSpy.mock.calls[0][0])).toMatch(/^https:\/\/api\.github\.com\//)
  })
})
