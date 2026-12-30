// "הצעות ספרים" בניהול (fetch מדומה): טעינה, אישור עם תגובה, תגובה בלבד, 409, והרשאת הדף.
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Suspense } from 'react'
import { ToastProvider } from '@/components/ui/Toast'

const session = vi.hoisted(() => ({ current: null }))
vi.mock('next-auth', () => ({ getServerSession: async () => session.current }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('next/navigation', () => ({ usePathname: () => '/library/admin/book-suggestions', useSearchParams: () => new URLSearchParams(window.location.search) }))
vi.mock('next/link', () => ({ default: ({ href, prefetch, children, ...rest }) => <a href={href} {...rest}>{children}</a> }))

import AdminBookSuggestionsPage from '@/app/library/admin/book-suggestions/page'
import BookSuggestionsScreen from './BookSuggestionsScreen'

const item = (over) => ({
  _id: 's1', bookName: 'אחי וראש', authorEra: 'אחרונים', link: 'https://www.nli.org.il/he/books/1', linkStatus: 'unverified', pagesCommitment: 20,
  clarity: 'clear', scriptType: 'rashi', textStreams: 2, status: 'pending', revision: 0, userName: 'מציע', createdAt: '2026-12-01T10:00:00Z', replies: [], decidedAt: null, ...over,
})
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
let rows
let patches
let lists
let onPatch
beforeEach(() => {
  rows = [item({ notifyByEmail: true }), item({ _id: 's2', bookName: 'ספר שני', linkStatus: 'ok' })]
  patches = []
  lists = []
  onPatch = (id, body) => {
    const updated = item({ _id: id, status: { approve: 'approved', reject: 'rejected' }[body.action] || 'pending', replies: body.reply ? [{ text: body.reply, byName: 'מנהל', at: '2026-12-02T10:00:00Z' }] : [] })
    rows = updated.status === 'pending' ? rows.map((r) => (r._id === id ? updated : r)) : rows.filter((r) => r._id !== id)
    return json({ success: true, suggestion: updated })
  }
  window.history.replaceState(null, '', '/library/admin/book-suggestions')
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    if (init.method === 'PATCH') {
      const body = JSON.parse(init.body)
      patches.push({ url, body })
      return onPatch(url.split('/').pop(), body)
    }
    lists.push(url)
    return json({ success: true, suggestions: rows, counts: { pending: rows.length, approved: 0, rejected: 0, all: rows.length }, total: rows.length, pageSize: 20 })
  }))
})
const show = () => render(<ToastProvider><BookSuggestionsScreen /></ToastProvider>)
const card = async (name) => (await screen.findByRole('heading', { name: new RegExp(name) })).closest('li')

describe('מסך הצעות הספרים', () => {
  test('כרטיס: פרטי ההצעה וסימון לקישור שלא נבדק', async () => {
    show()
    const first = within(await card('אחי וראש'))
    expect(first.getByText('כתב רש"י')).toBeInTheDocument()
    expect(first.getByText(/לא נבדק אוטומטית/)).toBeInTheDocument()
    expect(first.getByText('המציע ביקש לקבל את התשובה גם במייל.')).toBeInTheDocument()
    expect(within(await card('ספר שני')).queryByText(/לא נבדק אוטומטית|גם במייל/)).toBeNull()
  })

  test('אישור עם תגובה: נשלח, והכרטיס יוצא מהממתינות', async () => {
    const user = userEvent.setup()
    show()
    const first = within(await card('אחי וראש'))
    await user.type(first.getByLabelText(/תגובה למציע/), 'תודה')
    await user.click(first.getByRole('button', { name: /^אשר/ }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: /אחי וראש/ })).toBeNull())
    expect(patches).toEqual([{ url: '/api/admin/book-suggestions/s1', body: { action: 'approve', reply: 'תודה', revision: 0 } }])
    expect(await card('ספר שני')).toBeInTheDocument()
  })

  test('תגובה בלבד: חסומה בלי טקסט; אחרי שליחה מוצגת והשדה מתרוקן', async () => {
    const user = userEvent.setup()
    show()
    const first = within(await card('אחי וראש'))
    await user.click(first.getByRole('button', { name: /שלח תגובה בלבד/ }))
    expect(patches).toHaveLength(0)
    await user.type(first.getByLabelText(/תגובה למציע/), 'איזו מהדורה?')
    await user.click(first.getByRole('button', { name: /שלח תגובה בלבד/ }))
    await waitFor(() => expect(first.getByLabelText(/תגובה למציע/)).toHaveValue(''))
    expect(first.getByText('איזו מהדורה?')).toBeInTheDocument()
  })

  test('הכרעה שהסתיימה אחרי מעבר לשונית מרעננת את הלשונית הנוכחית', async () => {
    const pending = Promise.withResolvers()
    onPatch = () => pending.promise
    const user = userEvent.setup()
    const view = show()
    const first = within(await card('אחי וראש'))
    await user.click(first.getByRole('button', { name: /^אשר/ }))
    window.history.replaceState(null, '', '/library/admin/book-suggestions?status=approved')
    view.rerender(<ToastProvider><BookSuggestionsScreen /></ToastProvider>)
    await waitFor(() => expect(lists.at(-1)).toContain('status=approved'))
    const previousLoads = lists.length
    pending.resolve(json({ success: true, suggestion: item({ status: 'approved' }) }))
    await waitFor(() => expect(lists.length).toBeGreaterThan(previousLoads))
    expect(lists.at(-1)).toContain('status=approved')
  })

  test('שגיאת שרת: ההודעה בכרטיס, והתגובה שנכתבה נשארת', async () => {
    const user = userEvent.setup()
    onPatch = () => json({ success: false, error: 'ההצעה עודכנה בינתיים בידי מנהל אחר. רענן ונסה שוב.' }, 409)
    show()
    const first = within(await card('אחי וראש'))
    await user.type(first.getByLabelText(/תגובה למציע/), 'תודה')
    await user.click(first.getByRole('button', { name: /^אל תאשר/ }))
    expect(await first.findByText(/עודכנה בינתיים/)).toBeInTheDocument()
    expect(first.getByLabelText(/תגובה למציע/)).toHaveValue('תודה')
  })
})

describe('הרשאת הדף', () => {
  test.each(['admin', 'admin_books'])('%s — המסך', async (role) => {
    session.current = { user: { role } }
    expect((await AdminBookSuggestionsPage()).type).toBe(Suspense)
  })
  test.each(['admin_books_only', 'admin_plugins', 'user'])('%s — אין הרשאה', async (role) => {
    session.current = { user: { role } }
    render(await AdminBookSuggestionsPage())
    expect(screen.getByText(/המסך פתוח למנהל כללי ולמנהל ספרים/)).toBeInTheDocument()
  })
})
