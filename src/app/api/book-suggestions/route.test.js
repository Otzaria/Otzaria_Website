// @vitest-environment node
// ראוטי הצעות הספרים: 401 בלי session, 403 בניהול למי שאינו מנהל ספרים, תרגום תוצאות ל-HTTP, no-store ומגבלת קצב.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  session: vi.fn(), create: vi.fn(), mine: vi.fn(), count: vi.fn(), prepareMail: vi.fn(), seen: vi.fn(), adminList: vi.fn(), decide: vi.fn(), check: vi.fn(), mail: vi.fn(),
}))
vi.mock('next/server', async (original) => ({ ...(await original()), after: (work) => work() }))
vi.mock('@/lib/emailService', () => ({ sendBookSuggestionReply: m.mail }))
vi.mock('@/lib/db', () => ({ default: vi.fn().mockResolvedValue(undefined) }))
vi.mock('next-auth', () => ({ getServerSession: m.session }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/bookSuggestions/server', () => ({
  countUnseenSuggestions: m.count, prepareReplyMail: m.prepareMail, createSuggestion: m.create, listMySuggestions: m.mine, markSuggestionsSeen: m.seen, listAdminSuggestions: m.adminList, decideSuggestion: m.decide,
}))
vi.mock('@/lib/bookSuggestions/linkCheck', () => ({ checkLink: m.check }))

import { GET, POST } from './route'
import { POST as SEEN } from './seen/route'
import { POST as CHECK } from './check-link/route'
import { GET as ADMIN_GET } from '../admin/book-suggestions/route'
import { PATCH } from '../admin/book-suggestions/[id]/route'

const req = (body, method = 'POST') => new Request('http://x/api', { method, body: JSON.stringify(body) })
const patch = (body) => PATCH(req(body, 'PATCH'), { params: Promise.resolve({ id: 's1' }) })
const mine = (query = '') => GET(new Request(`http://x/api/book-suggestions${query}`))
const adminGet = () => ADMIN_GET(new Request('http://x/api/admin/book-suggestions?status=all'))
const as = (role, id = 'u1') => m.session.mockResolvedValue({ user: { _id: id, role, name: 'מ' } })

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset()
  as('user')
})

describe('הרשאות', () => {
  it('בלי session — 401 בכל הנתיבים, בלי שום פעולה', async () => {
    m.session.mockResolvedValue(null)
    const responses = await Promise.all([mine(), POST(req({})), SEEN(req({})), CHECK(req({ link: 'x' })), adminGet(), patch({})])
    expect(responses.map((r) => r.status)).toEqual([401, 401, 401, 401, 401, 401])
    for (const fn of [m.create, m.mine, m.seen, m.adminList, m.decide, m.check]) expect(fn).not.toHaveBeenCalled()
  })

  it.each(['user', 'admin_books_only', 'admin_plugins', 'admin_ocr'])('ניהול כ-%s — 403', async (role) => {
    as(role)
    expect([(await adminGet()).status, (await patch({ action: 'approve' })).status]).toEqual([403, 403])
    expect(m.decide).not.toHaveBeenCalled()
  })

  it.each(['admin', 'admin_books'])('ניהול כ-%s — מותר', async (role) => {
    as(role)
    m.adminList.mockResolvedValue({ ok: true, suggestions: [], counts: {}, total: 0 })
    m.decide.mockResolvedValue({ ok: true, suggestion: { _id: 's1' } })
    const res = await adminGet()
    expect(await res.json()).toEqual({ success: true, suggestions: [], counts: {}, total: 0 })
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect((await patch({ action: 'approve' })).status).toBe(200)
    expect(m.decide).toHaveBeenCalledWith(expect.objectContaining({ role }), 's1', { action: 'approve' })
  })
})

describe('מייל למציע אחרי תשובת מנהל', () => {
  it('נשלח כשיש למי, ולא נחשף בתשובה למנהל', async () => {
    as('admin')
    const mail = { to: 'u@example.com', bookName: 'ספר', action: 'approve', reply: '' }
    m.prepareMail.mockResolvedValueOnce(mail)
    m.decide.mockResolvedValueOnce({ ok: true, suggestion: { _id: 's1' }, mail: { userId: 'u1' } })
    expect(await (await patch({ action: 'approve' })).json()).toEqual({ success: true, suggestion: { _id: 's1' } })
    await vi.waitFor(() => expect(m.mail).toHaveBeenCalledExactlyOnceWith(mail))
    m.decide.mockResolvedValueOnce({ ok: true, suggestion: {}, mail: null })
    await patch({ action: 'approve' })
    m.decide.mockResolvedValueOnce({ ok: false, status: 409, error: 'x' })
    await patch({ action: 'approve' })
    expect(m.mail).toHaveBeenCalledTimes(1)
  })
})

describe('צד המשתמש', () => {
  it('שליחה — 201; שגיאה — הסטטוס, ההודעה והשדה', async () => {
    m.create.mockResolvedValueOnce({ ok: true, suggestion: { _id: 's1' } })
    const created = await POST(req({ bookName: 'א' }))
    expect([created.status, created.headers.get('cache-control')]).toEqual([201, 'private, no-store'])
    m.create.mockResolvedValueOnce({ ok: false, status: 400, error: 'הקישור לא נמצא', field: 'link' })
    const failed = await POST(req({}))
    expect(failed.status).toBe(400)
    expect(await failed.json()).toEqual({ success: false, error: 'הקישור לא נמצא', code: 'link' })
    expect((await POST(new Request('http://x', { method: 'POST', body: '{x' }))).status).toBe(400)
    expect((await POST(req({ bookName: 'x'.repeat(24 * 1024) }))).status).toBe(413)
  })

  it('מונה נפרד, עמוד לפי סמן וסימון הגרסאות שהוצגו', async () => {
    m.count.mockResolvedValue(2)
    expect(await (await mine('?summary=1')).json()).toEqual({ success: true, unseenCount: 2 })
    expect(m.mine).not.toHaveBeenCalled()
    m.mine.mockResolvedValue({ ok: true, suggestions: [], next: null })
    expect(await (await mine('?before=next')).json()).toEqual({ success: true, suggestions: [], next: null })
    expect(m.mine).toHaveBeenCalledWith(expect.objectContaining({ _id: 'u1' }), 'next')
    const suggestions = [{ _id: 's1', revision: 1 }]
    m.seen.mockResolvedValue({ ok: true })
    expect((await SEEN(req({ suggestions }))).status).toBe(200)
    expect(m.seen).toHaveBeenCalledWith(expect.objectContaining({ _id: 'u1' }), suggestions)
  })

  it('חריגה — 500 בעברית בלי פרטים פנימיים', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    m.mine.mockRejectedValue(new Error('mongo secret'))
    const res = await mine()
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('secret')
    log.mockRestore()
  })

  it('בדיקת קישור: מחזירה רק את התוצאה, ומוגבלת לכל משתמש', async () => {
    as('user', 'limited')
    m.check.mockResolvedValue({ status: 'missing' })
    expect(await (await CHECK(req({ link: 'https://a.org/1' }))).json()).toEqual({ success: true, status: 'missing' })
    const more = []
    for (let i = 0; i < 10; i += 1) more.push((await CHECK(req({ link: 'https://a.org/1' }))).status)
    expect(more.at(-1)).toBe(429)
    expect((await POST(req({}))).status).toBe(429)
    expect(m.create).not.toHaveBeenCalled()
    as('user', 'someone-else')
    expect((await CHECK(req({ link: 'https://a.org/1' }))).status).toBe(200)
  })
})
