// חלונית פרטי הפריט: מצבי טעינה, לא נמצא, שגיאה וניסיון חוזר, ותצוגת PR.
import { afterEach, describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { makeIssue, makePr } from '@/lib/devhub/hub/testing/fixtures'
import ItemDrawer from './ItemDrawer'

afterEach(() => vi.unstubAllGlobals())
const respond = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body })
const common = { state: 'open', author: 'reporter', createdAt: '2026-11-01T10:00:00Z', updatedAt: '2026-11-10T10:00:00Z', body: 'תיאור', bodyTruncated: false, comments: [], commentsTotal: 0, activity: [], reportLink: null }

describe('ItemDrawer', () => {
  test('בזמן הטעינה: מצב טעינה מוכרז, ואחר כך התוכן', async () => {
    let finish
    vi.stubGlobal('fetch', vi.fn(() => new Promise((r) => { finish = r })))
    render(<ItemDrawer item={makeIssue({ number: 4, title: 'משימה' })} onClose={() => {}} />)
    expect(await screen.findByRole('status', { name: 'טוען פרטים' })).toBeInTheDocument()
    finish(respond(200, { ok: true, details: { ...common, kind: 'issue', subIssues: [], subIssuesTotal: 0, blockedBy: [], linkedPrs: [] } }))
    expect(await screen.findByText('תיאור')).toBeInTheDocument()
  })

  test('404: "הפריט לא נמצא" (גם עבור פריט בלי הרשאה, באותו ניסוח)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respond(404, { ok: false })))
    render(<ItemDrawer item={makeIssue({ number: 4 })} onClose={() => {}} />)
    expect(await screen.findByText('הפריט לא נמצא')).toBeInTheDocument()
  })

  test('שגיאה: הודעה וכפתור ניסיון חוזר שטוען שוב', async () => {
    const user = userEvent.setup()
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(respond(502, { ok: false, message: 'x' }))
      .mockResolvedValueOnce(respond(200, { ok: true, details: { ...common, kind: 'issue', subIssues: [], subIssuesTotal: 0, blockedBy: [], linkedPrs: [] } }))
    vi.stubGlobal('fetch', fetchMock)
    render(<ItemDrawer item={makeIssue({ number: 4 })} onClose={() => {}} />)
    expect(await screen.findByRole('alert')).toHaveTextContent('טעינת הפרטים נכשלה')
    await user.click(screen.getByRole('button', { name: 'ניסיון חוזר' }))
    expect(await screen.findByText('תיאור')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  test('PR: איסויים שנסגרים, סקירות, תגובות ופעילות; קישור ל-GitHub', async () => {
    const details = {
      ...common, kind: 'pr', merged: false, closingIssues: [{ key: 'otzaria#5', title: 'באג ישן', state: 'open' }],
      reviews: [{ author: 'rev', state: 'APPROVED' }], comments: [{ id: 'c1', author: 'rev', createdAt: '2026-11-11T10:00:00Z', body: 'נראה טוב', truncated: false }], commentsTotal: 1,
      activity: [{ type: 'labeled', actor: 'rev', at: '2026-11-11T11:00:00Z', detail: { label: 'bug' } }],
    }
    vi.stubGlobal('fetch', vi.fn(async () => respond(200, { ok: true, details })))
    render(<ItemDrawer item={makePr({ number: 8, title: 'תיקון' })} onClose={() => {}} />)
    expect(await screen.findByText('באג ישן')).toBeInTheDocument()
    expect(screen.getByText(/אישר/)).toBeInTheDocument()
    expect(screen.getByText('נראה טוב')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /פתיחה ב-GitHub/ })).toHaveAttribute('href', 'https://github.com/Otzaria/otzaria/pull/8')
  })
})
