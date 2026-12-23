// @vitest-environment node
import { beforeEach, expect, test, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ session: vi.fn(), books: vi.fn(), pages: vi.fn() }))
vi.mock('next-auth', () => ({ getServerSession: mocks.session }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/db', () => ({ default: vi.fn() }))
vi.mock('@/models/Book', () => ({ default: { find: mocks.books } }))
vi.mock('@/models/Page', () => ({ default: { find: mocks.pages } }))
import { GET } from './route'
const owner = '111111111111111111111111'
beforeEach(() => { limits.length = 0; vi.clearAllMocks(); mocks.session.mockResolvedValue({ user: { id: owner } }) })
const limits = []
// שרשרת mongoose מדומה: select/sort/limit בכל סדר, lean מסיים
const query = data => {
  const chain = { select: () => chain, sort: () => chain, limit: n => { limits.push(n); return chain }, lean: async () => data }
  return chain
}
test('large personal books retain every page, including pages past the old silent limit', async () => {
  const pages = Array.from({ length: 3005 }, (_, i) => ({ book: 'b', pageNumber: i + 1, status: 'available' }))
  mocks.pages.mockReturnValueOnce(query([])).mockReturnValueOnce(query(pages))
  mocks.books.mockReturnValueOnce(query([{ _id: 'b', ownerId: owner, name: 'large', slug: 'large' }])).mockReturnValueOnce(query([]))
  const res = await GET()
  expect(res.status).toBe(200)
  expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  const body = await res.json()
  expect(body.books[0].pages).toHaveLength(3005)
  expect(body.books[0].pages.at(-1).pageNumber).toBe(3005)
})
test('requires an authenticated valid user before reading any private data', async () => {
  mocks.session.mockResolvedValueOnce(null)
  expect((await GET()).status).toBe(401)
  mocks.session.mockResolvedValueOnce({ user: { id: 'invalid' } })
  expect((await GET()).status).toBe(400)
  expect(mocks.books).not.toHaveBeenCalled()
})
test('every query is bounded and a capped result is flagged as truncated', async () => {
  mocks.pages.mockReturnValueOnce(query([])).mockReturnValueOnce(query([]))
  mocks.books.mockReturnValueOnce(query([{ _id: 'b', ownerId: owner, name: 'x', slug: 'x' }])).mockReturnValueOnce(query([]))
  const body = await (await GET()).json()
  expect(limits).toHaveLength(3)
  expect(limits.every(n => Number.isInteger(n) && n > 0)).toBe(true)
  expect(body.truncated).toBe(false)
  const pages = Array.from({ length: 20000 }, (_, i) => ({ book: 'b', pageNumber: i + 1, status: 'available' }))
  mocks.pages.mockReturnValueOnce(query([])).mockReturnValueOnce(query(pages))
  mocks.books.mockReturnValueOnce(query([{ _id: 'b', ownerId: owner, name: 'x', slug: 'x' }])).mockReturnValueOnce(query([]))
  expect((await (await GET()).json()).truncated).toBe(true)
})
