// חלונית הפרטים: לוח הניהול ("פעולות ניהול") כשמועבר, וקישורי Diff / בדיקות ל-PR (הכתיבה ל-PR נשארת ב-GitHub).
import { afterEach, describe, expect, test, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { makeIssue, makePr } from '@/lib/devhub/hub/testing/fixtures'
import ItemDrawer from './ItemDrawer'

afterEach(() => vi.unstubAllGlobals())
const common = { state: 'open', author: 'a', createdAt: '2026-11-01T10:00:00Z', updatedAt: '2026-11-10T10:00:00Z', body: 'תיאור', bodyTruncated: false, comments: [], commentsTotal: 0, activity: [], subIssues: [], subIssuesTotal: 0, blockedBy: [], linkedPrs: [], reportLink: null }
const stub = (details) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, details }) })))

describe('ItemDrawer: ניהול וקישורי PR', () => {
  test('עם manage: מוצג מקטע "פעולות ניהול" עם התוכן שהועבר', async () => {
    stub({ ...common, kind: 'issue' })
    render(<ItemDrawer item={makeIssue({ number: 4, title: 'משימה' })} onClose={() => {}} manage={<p>לוח הניהול</p>} />)
    expect(await screen.findByText('תיאור')).toBeInTheDocument()
    expect(screen.getByText('פעולות ניהול')).toBeInTheDocument()
    expect(screen.getByText('לוח הניהול')).toBeInTheDocument()
  })

  test('בלי manage: אין מקטע ניהול', async () => {
    stub({ ...common, kind: 'issue' })
    render(<ItemDrawer item={makeIssue({ number: 4, title: 'משימה' })} onClose={() => {}} />)
    expect(await screen.findByText('תיאור')).toBeInTheDocument()
    expect(screen.queryByText('פעולות ניהול')).toBeNull()
  })

  test('PR: קישורים ישירים ל-GitHub, ל-Diff ולבדיקות; issue — רק קישור אחד', async () => {
    stub({ ...common, kind: 'pr', merged: false, closingIssues: [], reviews: [] })
    const { unmount } = render(<ItemDrawer item={makePr({ number: 8, title: 'תיקון' })} onClose={() => {}} />)
    const dialog = await screen.findByRole('dialog', { name: 'תיקון' })
    expect(within(dialog).getByRole('link', { name: /Diff ב-GitHub/ })).toHaveAttribute('href', 'https://github.com/Otzaria/otzaria/pull/8/files')
    expect(within(dialog).getByRole('link', { name: /צפייה בבדיקות/ })).toHaveAttribute('href', 'https://github.com/Otzaria/otzaria/pull/8/checks')
    unmount()
    stub({ ...common, kind: 'issue' })
    render(<ItemDrawer item={makeIssue({ number: 4, title: 'משימה' })} onClose={() => {}} />)
    const issueDialog = await screen.findByRole('dialog', { name: 'משימה' })
    expect(within(issueDialog).queryByRole('link', { name: /Diff/ })).toBeNull()
  })
})
