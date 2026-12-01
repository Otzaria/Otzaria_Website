// אזור המפתחים: המתג הראשי (כבוי = 404) והלשוניות לפי הצופה.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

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
})
