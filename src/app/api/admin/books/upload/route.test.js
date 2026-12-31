// @vitest-environment node
import { afterAll, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import path from 'node:path'

const { uploads, createBook } = await vi.hoisted(async () => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const uploads = await mkdtemp(join(tmpdir(), 'otzaria-book-upload-'))
  vi.stubEnv('UPLOAD_DIR', uploads)
  return { uploads, createBook: vi.fn(async (book) => ({ ...book, _id: book.slug })) }
})

vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'admin', role: 'admin' } }) }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/db', () => ({ default: async () => {} }))
vi.mock('@/models/Book', () => ({ default: { exists: async () => null, create: createBook } }))
vi.mock('@/models/Page', () => ({ default: { insertMany: async () => {} } }))
vi.mock('@/lib/bookSourcePdfStore', () => ({ keepBookSourcePdf: async () => {} }))
vi.mock('@/lib/bookSourcePdf', () => ({ removeBookSourcePdf: async () => {} }))
vi.mock('@/lib/book-notifications/request', () => ({ queueBookNotification: async () => {} }))
vi.mock('@/lib/cacheTags', () => ({ CACHE_TAGS: {}, revalidateNow: () => {} }))
vi.mock('@/lib/pdfConverter', () => {
  let conversions = 0
  let release
  const bothStarted = new Promise(resolve => { release = resolve })
  return {
    convertPdfToImages: async (_buffer, folder) => {
      await fs.writeFile(path.join(folder, 'page.1.jpg'), '')
      conversions++
      if (conversions === 2) release()
      await bothStarted
      return [{ page: 1 }, { page: 2 }]
    },
  }
})

import { POST } from './route'

afterAll(async () => {
  vi.unstubAllEnvs()
  await fs.rm(uploads, { recursive: true, force: true })
})

function upload(hiddenPages) {
  const form = new FormData()
  form.set('pdf', new File(['placeholder'], 'book.pdf', { type: 'application/pdf' }))
  form.set('bookName', 'Shared slug')
  form.set('hiddenPages', hiddenPages)
  return POST(new Request('http://localhost/api/admin/books/upload', { method: 'POST', body: form }))
}

it('rejects an invalid range without removing a concurrent upload for the same book name', async () => {
  const [invalid, valid] = await Promise.all([upload('3'), upload('1')])
  expect(invalid.status).toBe(400)
  expect(valid.status).toBe(200)
  expect(createBook).toHaveBeenCalledTimes(1)
  const [book] = createBook.mock.calls[0]
  expect(book.hiddenPageRanges).toEqual([{ from: 1, to: 1 }])
  expect(await fs.readdir(path.join(uploads, 'books'))).toEqual([book.slug])
  await expect(fs.stat(path.join(uploads, 'books', book.slug, 'page.1.jpg'))).resolves.toBeDefined()
})
