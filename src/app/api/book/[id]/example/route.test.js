// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
const { session, bookFind, pageFind } = vi.hoisted(() => ({ session: vi.fn(), bookFind: vi.fn(), pageFind: vi.fn() }))
vi.mock('next-auth', () => ({ getServerSession: session }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/db', () => ({ default: async () => {} }))
vi.mock('@/models/Book', () => ({ default: { findOne: bookFind } }))
vi.mock('@/models/Page', () => ({ default: { findOne: pageFind } }))
import { GET } from './route'

const book = { _id: 'b1', examplePage: 1, name: 'ספר', hiddenPageRanges: [{ from: 1, to: 1 }] }
const call = () => GET(new Request('http://localhost/api/book/book/example'), { params: Promise.resolve({ id: 'book' }) })

beforeEach(() => {
  session.mockReset().mockResolvedValue(null)
  bookFind.mockReset().mockReturnValue({ lean: async () => book })
  pageFind.mockReset().mockReturnValue({ lean: async () => ({ content: 'שלום' }) })
})

it('hides the example from the public and authorizes a library admin with one session read', async () => {
  expect((await call()).status).toBe(404)
  expect(pageFind).not.toHaveBeenCalled()
  session.mockClear().mockResolvedValue({ user: { id: 'a1', role: 'admin_books' } })
  bookFind.mockReturnValue({ lean: async () => ({ ...book, isHidden: true }) })
  const res = await call()
  expect(res.status).toBe(200)
  expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  expect(await res.json()).toMatchObject({ text: { content: 'שלום' } })
  expect(session).toHaveBeenCalledTimes(1)
})
