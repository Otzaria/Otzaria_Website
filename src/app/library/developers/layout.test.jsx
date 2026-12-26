// אזור המפתחים: המתג הראשי (כבוי = 404) והלשוניות לפי הצופה.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'

const session = vi.hoisted(() => ({ current: null }))
vi.mock('next-auth', () => ({ getServerSession: async () => session.current }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/components/layout/Header', () => ({ default: () => <header>כותרת</header> }))
vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  usePathname: () => '/library/developers/repos',
}))

import DevelopersLayout from './layout'

describe('DevelopersLayout', () => {
  const saved = process.env.DEVELOPER_HUB_ENABLED
  beforeEach(() => { session.current = { user: { role: 'user' } } })
  afterEach(() => { process.env.DEVELOPER_HUB_ENABLED = saved })

  test.each([undefined, '', '0', 'false'])('המתג "%s" — 404', async (value) => {
    if (value === undefined) delete process.env.DEVELOPER_HUB_ENABLED
    else process.env.DEVELOPER_HUB_ENABLED = value
    await expect(DevelopersLayout({ children: <p>תוכן</p> })).rejects.toThrow('NEXT_NOT_FOUND')
  })

  test('דלוק — כותרת, לשוניות למשתמש מחובר (הפעילה לפי הכתובת) והתוכן', async () => {
    process.env.DEVELOPER_HUB_ENABLED = '1'
    render(await DevelopersLayout({ children: <p>תוכן</p> }))
    expect(screen.getByRole('heading', { level: 1, name: /אזור המפתחים/ })).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: 'אזור המפתחים' })
    expect(nav).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /קטלוג המאגרים/ })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByText('תוכן')).toBeInTheDocument()
  })
  test('לשוניות מרכז העבודה: "מרכז העבודה", "המשימות שלי" ו"ה-PRs שלי" תמיד; "משימות פנויות" וכללי הקצאה רק מאחורי המתג שלהם', async () => {
    const keys = ['DEVELOPER_HUB_AUTOMATION_ENABLED', 'DEVELOPER_HUB_AUTOMATION_TAKE', 'DEVELOPER_HUB_AUTOMATION_RULES']
    const savedAuto = Object.fromEntries(keys.map((k) => [k, process.env[k]]))
    try {
      process.env.DEVELOPER_HUB_ENABLED = '1'
      for (const k of keys) delete process.env[k]
      session.current = { user: { role: 'developer' } }
      const { unmount } = render(await DevelopersLayout({ children: <p>תוכן</p> }))
      const nav = screen.getByRole('navigation', { name: 'אזור המפתחים' })
      for (const name of [/מרכז העבודה/, /המשימות שלי/, /ה-PRs שלי/]) expect(within(nav).getByRole('link', { name })).toBeInTheDocument()
      expect(within(nav).queryByRole('link', { name: /משימות פנויות/ })).toBeNull()
      expect(within(nav).queryByRole('link', { name: /כללי הקצאה/ })).toBeNull()
      unmount()
      process.env.DEVELOPER_HUB_AUTOMATION_ENABLED = '1'
      process.env.DEVELOPER_HUB_AUTOMATION_TAKE = '1'
      process.env.DEVELOPER_HUB_AUTOMATION_RULES = '1'
      render(await DevelopersLayout({ children: <p>תוכן</p> }))
      const on = screen.getByRole('navigation', { name: 'אזור המפתחים' })
      expect(within(on).getByRole('link', { name: /משימות פנויות/ })).toBeInTheDocument()
      expect(within(on).getByRole('link', { name: /כללי הקצאה/ })).toBeInTheDocument()
    } finally {
      for (const k of keys) { if (savedAuto[k] === undefined) delete process.env[k]; else process.env[k] = savedAuto[k] }
    }
  })
})
