// משימות פתוחות ותור הסקירה: בלי GITHUB_DEVHUB_TOKEN — "לא מוגדר" מפורש, בלי שום בקשה ל-GitHub ובלי נתוני דוגמה
// (המשימות המודרכות מוצגות מהצילום, מסומנות בתאריך הבדיקה). עם טוקן ו-GitHub שנכשל — הודעה בעברית לפי סוג הכישלון.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'

vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'u1', role: 'user' } }) }))
vi.mock('@/lib/devhub/identity', async (orig) => ({ ...(await orig()), getViewerGithubIdentity: async () => null }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))

import DevelopersTasksPage from './page'
import DevelopersReviewsPage from '../reviews/page'
import { getDevhubGithub } from '@/lib/devhub/github'

const response = (status, body, headers = {}) => ({
  status, ok: status >= 200 && status < 300, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, text: async () => JSON.stringify(body),
})

describe('לשוניות GitHub', () => {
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

  test('תור הסקירה בלי טוקן — "לא מוגדר", בלי שורות ובלי פנייה לרשת', async () => {
    render(await DevelopersReviewsPage())
    expect(screen.getByRole('heading', { name: 'תור הסקירה: לא מוגדר' })).toBeInTheDocument()
    expect(screen.getByText('GITHUB_DEVHUB_TOKEN')).toBeInTheDocument()
    expect(screen.queryByRole('listitem')).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test('משימות פתוחות בלי טוקן — הרשימה הכללית "לא מוגדר"; המודרכות מהצילום ומסומנות כלא-נבדקות', async () => {
    render(await DevelopersTasksPage())
    expect(screen.getByRole('heading', { name: 'משימות פתוחות: לא מוגדר' })).toBeInTheDocument()
    // שאילתות role על כל הדף איטיות ב-jsdom (תשע כרטיסים עם פירוט) — לכן לפי מזהה הכותרת של האזור
    const guided = document.getElementById('newcomer-tasks').closest('section')
    expect(within(guided).getByText(/לא נבדק מול GitHub כעת/)).toBeInTheDocument()
    expect(guided.querySelectorAll('li').length).toBeGreaterThan(0)
    const general = document.getElementById('all-open-tasks').closest('section')
    expect(general.querySelector('li')).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test('עם טוקן ו-GitHub לא זמין (רשת) — "GitHub אינו זמין", בלי שורות ובלי משימות שלא אומתו', async () => {
    process.env.GITHUB_DEVHUB_TOKEN = 'test-token-unavailable'
    render(await DevelopersTasksPage())
    expect(screen.getByRole('heading', { name: 'משימות פתוחות: GitHub אינו זמין כרגע' })).toBeInTheDocument()
    expect(screen.queryByRole('listitem')).toBeNull()
    expect(fetchSpy).toHaveBeenCalled()
    expect(String(fetchSpy.mock.calls[0][0])).toMatch(/^https:\/\/api\.github\.com\//)
    expect(screen.getByRole('link', { name: /פתיחה ב-GitHub/ })).toHaveAttribute('href', expect.stringMatching(/^https:\/\/github\.com\/issues\?q=/))
  })

  test('עם טוקן ומגבלת קצב — הודעה בעברית עם שעת האיפוס, ובלי בקשות נוספות עד האיפוס', async () => {
    process.env.GITHUB_DEVHUB_TOKEN = 'test-token-rate-limited'
    const reset = Math.floor(Date.now() / 1000) + 600
    fetchSpy.mockResolvedValue(response(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }))
    render(await DevelopersTasksPage())
    expect(screen.getByRole('heading', { name: 'משימות פתוחות: הגענו למגבלת הבקשות של GitHub' })).toBeInTheDocument()
    expect(screen.getByText(/אפשר לנסות שוב בשעה/)).toBeInTheDocument()
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(getDevhubGithub({ token: 'test-token-rate-limited' }).rateLimit().blockedUntil).toBe(reset * 1000)
  })
})
