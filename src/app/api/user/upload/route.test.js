// @vitest-environment node
// העלאת PDF (ספר אישי וספר בניהול) מול MongoDB אמיתי וההמרה האמיתית: הקובץ נכתב פעם אחת, כמקור הספר.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'

const env = await vi.hoisted(async () => {
  const os = await import('node:os')
  const path = await import('node:path')
  const fs = await import('node:fs')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'book-upload-'))
  const previous = Object.fromEntries(['UPLOAD_DIR', 'BOOK_SOURCE_DIR', 'PDF_CONVERTER_RENDERER'].map((key) => [key, process.env[key]]))
  process.env.UPLOAD_DIR = path.join(tmp, 'uploads')
  process.env.BOOK_SOURCE_DIR = path.join(tmp, 'sources')
  return { tmp, uploads: process.env.UPLOAD_DIR, previous, duringConversion: [], failAfterConversion: false }
})

vi.mock('@/lib/db', () => ({ default: vi.fn().mockResolvedValue(undefined) }))
vi.mock('next-auth', () => ({ getServerSession: vi.fn().mockResolvedValue({ user: { id: '507f1f77bcf86cd799439099', name: 'בודק', role: 'admin' } }) }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/cacheTags', async (original) => ({ ...(await original()), revalidateNow: vi.fn() }))
vi.mock('@/lib/pdfConverter', async (original) => {
  const { convertPdfToImages } = await original()
  const { readdir } = await import('node:fs/promises')
  return {
    convertPdfToImages: async (source, folder) => {
      env.duringConversion = await readdir(folder)
      const result = await convertPdfToImages(source, folder)
      if (env.failAfterConversion) throw new Error('simulated failure after writing page images')
      return result
    },
  }
})

import path from 'node:path'
import fs from 'node:fs/promises'
import { PDFDocument } from 'pdf-lib'
import Book from '@/models/Book'
import Page from '@/models/Page'
import { bookSourcePdfPath } from '@/lib/bookSourcePdf'
import { startMongo } from '@/lib/corrections/testing/mongo.js'
import { POST as userUpload } from './route'
import { POST as adminUpload } from '@/app/api/admin/books/upload/route'

let db
beforeAll(async () => { db = await startMongo() }, 120000)
afterAll(async () => {
  if (db && !db.skip) await db.stop()
  await fs.rm(env.tmp, { recursive: true, force: true })
  for (const [key, value] of Object.entries(env.previous)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})
beforeEach(async (ctx) => {
  if (db.skip) return ctx.skip()
  await db.reset()
  await fs.rm(env.uploads, { recursive: true, force: true })
  await fs.rm(process.env.BOOK_SOURCE_DIR, { recursive: true, force: true })
  env.failAfterConversion = false
})

describe.each(['raw', 'legacy'])('העלאת PDF (%s)', (renderer) => {
  beforeEach(() => { process.env.PDF_CONVERTER_RENDERER = renderer })
  it.each([['ספר אישי', userUpload], ['ניהול', adminUpload]])('%s: אין עותק נוסף של ה-PDF בתיקיית העמודים, והמקור נשמר כמו שהועלה', async (name, upload) => {
    const doc = await PDFDocument.create()
    for (let i = 0; i < 2; i++) doc.addPage([300, 400]).drawText(`page ${i + 1}`)
    const pdf = Buffer.from(await doc.save())
    const form = new FormData()
    form.set('pdf', new File([pdf], 'book.pdf', { type: 'application/pdf' }))
    form.set('bookName', `בדיקה ${name}`)

    const res = await upload(new Request('http://localhost/upload', { method: 'POST', body: form }))
    expect(res.status).toBe(200)
    const book = await Book.findById((await res.json()).bookId).lean()

    expect(env.duringConversion).toEqual([])
    expect((await fs.readdir(path.join(env.uploads, 'books', book.slug))).sort()).toEqual(['page.1.jpg', 'page.2.jpg'])
    expect(await Page.countDocuments({ book: book._id })).toBe(2)
    expect(book.sourcePdf).toMatchObject({ pages: 2, bytes: pdf.length })
    expect((await fs.readFile(bookSourcePdfPath(book._id))).equals(pdf)).toBe(true)
  }, 30000)

  it.each([['ספר אישי', userUpload], ['ניהול', adminUpload]])('%s: כשל לאחר כתיבת תמונות מנקה את הקבצים ואינו שומר ספר', async (name, upload) => {
    env.failAfterConversion = true
    const doc = await PDFDocument.create()
    doc.addPage([300, 400]).drawText('rollback')
    const form = new FormData()
    form.set('pdf', new File([await doc.save()], 'book.pdf', { type: 'application/pdf' }))
    form.set('bookName', `כשל ${name}`)

    const res = await upload(new Request('http://localhost/upload', { method: 'POST', body: form }))
    expect(res.status).toBe(500)
    expect(await Book.countDocuments({})).toBe(0)
    expect(await Page.countDocuments({})).toBe(0)
    expect(await fs.readdir(path.join(env.uploads, 'books'))).toEqual([])
    expect(await fs.stat(process.env.BOOK_SOURCE_DIR).catch((err) => err.code)).toBe('ENOENT')
  }, 30000)
})
