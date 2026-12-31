// @vitest-environment node
// העלאה והורדה של קבצים בצ'אט ה-AI מול MongoDB אמיתי עם GridFS (mongodb-memory-server). בלי הבינארי — מדולג.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'

const { accessMock } = vi.hoisted(() => ({ accessMock: vi.fn() }))
vi.mock('@/lib/db', () => ({ default: vi.fn().mockResolvedValue(undefined) }))
vi.mock('next-auth', () => ({ getServerSession: vi.fn() }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/ai/access', async (importOriginal) => ({ ...(await importOriginal()), requireAiAccess: accessMock }))

import { createHash } from 'crypto'
import mongoose from 'mongoose'
import { zipSync, strToU8 } from 'fflate'
import AiAttachment from '@/models/AiAttachment'
import { startAiMongo } from '@/lib/ai/testing/mongo.js'
import { POST } from './route'
import { GET } from './[id]/route'

vi.setConfig({ testTimeout: 30000 })

let db
beforeAll(async () => {
  db = await startAiMongo()
}, 120000)
afterAll(async () => {
  if (db && !db.skip) await db.stop()
})

const USER = { id: new mongoose.Types.ObjectId().toString(), name: 'אשר', roles: ['admin'], isAdmin: true }

beforeEach(async (ctx) => {
  if (db.skip) return ctx.skip()
  await db.reset()
  accessMock.mockResolvedValue({ ok: true, user: USER })
})

function upload(bytes, filename, headers = {}) {
  const form = new FormData()
  form.append('file', new Blob([bytes]), filename)
  return POST(new Request('http://localhost/api/ai/attachments', { method: 'POST', body: form, headers }))
}
const download = (id) => GET(new Request('http://localhost/x'), { params: Promise.resolve({ id: String(id) }) })

describe('POST /api/ai/attachments + GET /api/ai/attachments/[id]', () => {
  it('קובץ טקסט: 201, טקסט שחולץ ו-sha256; הורדה כ-attachment עם nosniff', async () => {
    const bytes = new TextEncoder().encode('\uFEFFשלום עולם')
    const res = await upload(bytes, 'notes/הערות.md')
    expect(res.status).toBe(201)
    const { attachment } = await res.json()
    expect(attachment).toMatchObject({ filename: 'הערות.md', kind: 'text', size: bytes.length, contentType: 'text/plain; charset=utf-8' })
    const saved = await AiAttachment.findById(attachment.id).lean()
    expect(saved).toMatchObject({ extractedText: 'שלום עולם', sha256: createHash('sha256').update(bytes).digest('hex'), messageId: null, uploadedByName: 'אשר' })

    const dl = await download(attachment.id)
    expect(dl.status).toBe(200)
    expect(dl.headers.get('content-disposition')).toMatch(/^attachment; /)
    expect(dl.headers.get('x-content-type-options')).toBe('nosniff')
    expect(dl.headers.get('content-length')).toBe(String(bytes.length))
    expect(new Uint8Array(await dl.arrayBuffer())).toEqual(bytes)
  })

  it('תמונה — inline; DOCX — הטקסט שחולץ', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
    const img = await (await upload(png, 'pic.png')).json()
    expect(img.attachment.kind).toBe('image')
    expect((await download(img.attachment.id)).headers.get('content-disposition')).toMatch(/^inline; /)

    const docx = zipSync({ 'word/document.xml': strToU8('<w:document><w:body><w:p><w:r><w:t>פסקה</w:t></w:r></w:p></w:body></w:document>') })
    const d = await (await upload(docx, 'doc.docx')).json()
    expect(d.attachment.kind).toBe('docx')
    expect((await AiAttachment.findById(d.attachment.id).lean()).extractedText).toBe('פסקה')
  })

  it('סוג לא נתמך → 400; גודל מוצהר חורג → 413; בלי קובץ → 400; הורדה של קובץ שאינו קיים → 404', async () => {
    const exe = await upload(new Uint8Array([0x4d, 0x5a, 0x90, 0]), 'setup.exe')
    expect(exe.status).toBe(400)
    expect((await exe.json()).error).toMatch(/אינו נתמך/)
    const big = await POST(new Request('http://localhost/api/ai/attachments', { method: 'POST', body: 'x', headers: { 'content-length': String(50 * 1024 * 1024) } }))
    expect(big.status).toBe(413)
    const none = await POST(new Request('http://localhost/api/ai/attachments', { method: 'POST', body: new FormData() }))
    expect(none.status).toBe(400)
    expect((await download(new mongoose.Types.ObjectId())).status).toBe(404)
    expect((await download('zzz')).status).toBe(404)
    expect(await AiAttachment.countDocuments()).toBe(0)
  })
})
