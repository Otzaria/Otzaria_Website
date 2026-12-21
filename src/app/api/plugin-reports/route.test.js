// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import crypto from 'node:crypto'
import mongoose from 'mongoose'

const mocks = vi.hoisted(() => ({ notify: vi.fn(), rateLimit: vi.fn() }))
vi.mock('@/lib/db', () => ({ default: async () => {} }))
vi.mock('@/lib/emailService', () => ({ sendPluginReportNotification: (...args) => mocks.notify(...args) }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: (...args) => mocks.rateLimit(...args) }))

import { startMongo } from '@/lib/corrections/testing/mongo'
import PluginReport from '@/models/PluginReport'
import Plugin from '@/models/Plugin'
import FileStorage from '@/models/FileStorage'
import { saveFileToGridFS, deleteFileFromGridFS } from '@/lib/gridfs-service'
import { handlePluginReportPost, createPluginReportAdmission } from '@/lib/plugin-reports/handler'
import { computeContentHash } from '@/lib/plugin-reports/service'
import { ANIMATED_GIF, GIF89A } from '@/lib/app-reports/testing/gif-fixtures'
import { POST } from './route'

const MiB = 1024 * 1024
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)])
const png2 = Buffer.concat([PNG, Buffer.from('second')])
const sized = (head, size) => Buffer.concat([head, Buffer.alloc(size - head.length)])
const img = (buffer, fileName = 'shot.png') => ({ fileName, mimeType: 'image/png', data: buffer.toString('base64') })

const base = (over = {}) => ({
  reportId: `r-${crypto.randomUUID()}`, pluginUid: 'com.x.y', pluginName: 'מילון', pluginVersion: '1.0.0',
  reportType: 'bug', details: 'לא עובד', platform: 'web', ...over,
})
const post = (body, headers = {}) => POST(new Request('http://localhost/api/plugin-reports', {
  method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers,
}))
const gridFiles = () => mongoose.connection.db.collection('uploads.files').countDocuments()

describe('POST /api/plugin-reports', () => {
  let mongo
  const authorId = new mongoose.Types.ObjectId()
  const pluginId = new mongoose.Types.ObjectId()
  const userId = authorId

  beforeAll(async () => {
    mongo = await startMongo()
  }, 60000)
  afterAll(async () => { if (mongo && !mongo.skip) await mongo.stop() })
  beforeEach(async ({ skip }) => {
    if (mongo.skip) return skip(mongo.skip)
    await mongo.reset()
    await mongoose.connection.db.collection('uploads.files').deleteMany({})
    await mongoose.connection.db.collection('uploads.chunks').deleteMany({})
    await Plugin.collection.insertOne({ _id: pluginId, pluginUid: 'com.x.y', name: 'מילון', authorId })
    await mongoose.connection.db.collection('users').insertOne({ _id: userId, name: 'dev', email: 'dev@example.com' })
    mocks.notify.mockReset().mockResolvedValue({ sent: true })
    mocks.rateLimit.mockReset().mockReturnValue(true)
  })

  test('בלי attachments ההתנהגות כמו קודם: אין images ברשומה, ה-hash בנוסחה הישנה', async () => {
    const body = base()
    const response = await post(body)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ success: true, reportId: body.reportId, images: 0 })
    const doc = await PluginReport.findOne({ reportId: body.reportId }).lean()
    expect(doc.images).toBeUndefined()
    const legacy = crypto.createHash('sha256').update(['com.x.y', 'bug', 'לא עובד'].join('\0')).digest('hex')
    expect(doc.contentHash).toBe(legacy)
    expect(doc.developerId.toString()).toBe(authorId.toString())
    expect(mocks.notify).toHaveBeenCalledTimes(1)
    expect(await gridFiles()).toBe(0)
  })

  test('תמונות ו-GIF נשמרים ב-GridFS, ברשומה ובמייל (מטא-דאטה בלבד, בלי הבתים)', async () => {
    const body = base({ attachments: { images: [img(PNG), { fileName: 'a/b\\anim.gif', mimeType: 'image/gif', data: ANIMATED_GIF.toString('base64') }] } })
    const response = await post(body)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ success: true, images: 2 })
    const doc = await PluginReport.findOne({ reportId: body.reportId }).lean()
    expect(doc.images).toHaveLength(2)
    expect(doc.images[0]).toMatchObject({ size: PNG.length, mimeType: 'image/png', fileName: 'shot.png' })
    expect(doc.images[1]).toMatchObject({ mimeType: 'image/gif', fileName: 'anim.gif' })
    expect(doc.images[0]).not.toHaveProperty('publicToken')
    expect(await gridFiles()).toBe(2)
    const mail = mocks.notify.mock.calls[0][0]
    expect(mail.reportId).toBe(body.reportId)
    expect(mail.images).toEqual([
      { size: PNG.length, mimeType: 'image/png', fileName: 'shot.png' },
      { size: ANIMATED_GIF.length, mimeType: 'image/gif', fileName: 'anim.gif' },
    ])
  })

  test('mimeType שהוצהר אינו קובע — הסוג נגזר מהבתים', async () => {
    const body = base({ attachments: { images: [{ fileName: 'x.png', mimeType: 'image/png', data: GIF89A.toString('base64') }] } })
    expect((await post(body)).status).toBe(200)
    const doc = await PluginReport.findOne({ reportId: body.reportId }).lean()
    expect(doc.images[0].mimeType).toBe('image/gif')
  })

  test('אותו טקסט עם צילום אחר אינו כפילות; אותו טקסט ואותו צילום הוא כפילות בלי קבצים חדשים', async () => {
    const first = await (await post(base({ attachments: { images: [img(PNG)] } }))).json()
    expect(first.success).toBe(true)
    const other = await (await post(base({ attachments: { images: [img(png2)] } }))).json()
    expect(other.duplicate).toBeUndefined()
    expect(await PluginReport.countDocuments()).toBe(2)
    expect(await gridFiles()).toBe(2)

    const again = await post(base({ attachments: { images: [img(PNG)] } }))
    expect(await again.json()).toEqual({ success: true, duplicate: true, images: 1 })
    expect(await PluginReport.countDocuments()).toBe(2)
    expect(await gridFiles()).toBe(2)
  })

  test('דיווח ללא תמונות אינו כפילות של דיווח עם אותו טקסט ותמונה, ולהפך', async () => {
    await post(base({ attachments: { images: [img(PNG)] } }))
    const plain = await (await post(base())).json()
    expect(plain.duplicate).toBeUndefined()
    expect(computeContentHash('u', 'bug', 'd', [])).not.toBe(computeContentHash('u', 'bug', 'd', [{ sha256: 'ab' }]))
  })

  test('אותו reportId נשלח שוב: כפילות והקבצים הזמניים נמחקים', async () => {
    const body = base({ attachments: { images: [img(PNG)] } })
    await post(body)
    const retry = await post({ ...body, details: 'ניסוח אחר', attachments: { images: [img(png2)] } })
    expect(await retry.json()).toEqual({ success: true, duplicate: true, images: 1 })
    expect(await PluginReport.countDocuments()).toBe(1)
    expect(await gridFiles()).toBe(1)
  })

  test.each([
    ['חתימה שאינה תמונה', { images: [{ fileName: 'x.png', data: Buffer.from('not an image').toString('base64') }] }, 422],
    ['base64 פגום', { images: [{ fileName: 'x.png', data: '***not-base64***' }] }, 422],
    ['data חסר', { images: [{ fileName: 'x.png' }] }, 422],
    ['images אינו מערך', { images: 'x' }, 422],
    ['attachments אינו אובייקט', 'x', 422],
    ['יותר מ-5 תמונות', { images: Array.from({ length: 6 }, () => img(PNG)) }, 422],
    ['תמונה מעל 10MiB', { images: [img(sized(PNG, 10 * MiB + 1))] }, 413],
    ['סך הכול מעל 20MiB', { images: [img(sized(PNG, 7 * MiB)), img(sized(png2, 7 * MiB)), img(sized(Buffer.concat([PNG, Buffer.from('3')]), 7 * MiB))] }, 413],
  ])('%s → %i בלי שום כתיבה', async (_name, attachments, status) => {
    const response = await post(base({ attachments }))
    expect(response.status).toBe(status)
    expect(await response.json()).toHaveProperty('error')
    expect(await PluginReport.countDocuments()).toBe(0)
    expect(await gridFiles()).toBe(0)
    expect(mocks.notify).not.toHaveBeenCalled()
  })

  test('בדיוק 5 תמונות ו-10MiB לתמונה (בסך מתחת ל-20MiB) מתקבלים', async () => {
    const five = Array.from({ length: 5 }, (_, i) => img(Buffer.concat([PNG, Buffer.from(String(i))])))
    expect((await post(base({ attachments: { images: five } }))).status).toBe(200)
    expect((await post(base({ details: 'גדול', attachments: { images: [img(sized(PNG, 10 * MiB))] } }))).status).toBe(200)
  })

  test('גוף מעל התקרה לפי Content-Length → 413 בלי לקרוא אותו', async () => {
    const response = await post('{}', { 'content-length': String(29 * MiB) })
    expect(response.status).toBe(413)
  })

  test('גוף בלי Content-Length שחורג מהתקרה בזרימה → 413', async () => {
    const chunk = new Uint8Array(MiB)
    let sent = 0
    const body = new ReadableStream({
      pull(controller) {
        if (sent++ >= 30) return controller.close()
        controller.enqueue(chunk)
      },
    })
    const request = new Request('http://localhost/api/plugin-reports', { method: 'POST', body, duplex: 'half' })
    expect((await POST(request)).status).toBe(413)
  })

  test('JSON פגום → 400; שדות חובה חסרים → 400 כמו קודם', async () => {
    expect((await post('{')).status).toBe(400)
    expect((await post(base({ reportId: '' }))).status).toBe(400)
    expect((await post(base({ pluginUid: '' }))).status).toBe(400)
    expect((await post(base({ details: '   ' }))).status).toBe(400)
  })

  test('rate limit → 429', async () => {
    mocks.rateLimit.mockReturnValue(false)
    expect((await post(base())).status).toBe(429)
  })

  test('כשל באחסון → 503, קבצים שכבר נשמרו נמחקים ואין רשומה', async () => {
    let calls = 0
    const saveFile = async (...args) => {
      if (++calls === 2) throw new Error('disk full')
      return saveFileToGridFS(...args)
    }
    const body = base({ attachments: { images: [img(PNG), img(png2)] } })
    const request = new Request('http://localhost/api/plugin-reports', { method: 'POST', body: JSON.stringify(body) })
    const response = await handlePluginReportPost(request, { saveFile, deleteFile: deleteFileFromGridFS, notify: mocks.notify })
    expect(response.status).toBe(503)
    expect(await PluginReport.countDocuments()).toBe(0)
    expect(await gridFiles()).toBe(0)
  })

  test('כשל מטא-דאטה אחרי העלאה מנקה גם את קובץ ה-GridFS שהקורא לא קיבל', async () => {
    const spy = vi.spyOn(FileStorage, 'create').mockRejectedValueOnce(new Error('metadata down'))
    try {
      const response = await post(base({ attachments: { images: [img(PNG)] } }))
      expect(response.status).toBe(503)
    } finally {
      spy.mockRestore()
    }
    expect(await PluginReport.countDocuments()).toBe(0)
    expect(await gridFiles()).toBe(0)
    expect(await mongoose.connection.db.collection('uploads.chunks').countDocuments()).toBe(0)
  })

  test('כשל במייל אינו מכשיל דיווח שנשמר', async () => {
    mocks.notify.mockRejectedValue(new Error('smtp down'))
    const body = base({ attachments: { images: [img(PNG)] } })
    expect((await post(body)).status).toBe(200)
    expect(await PluginReport.countDocuments()).toBe(1)
  })

  test('כשל בכתיבת הרשומה → 500 והקבצים נמחקים', async () => {
    const spy = vi.spyOn(PluginReport, 'findOneAndUpdate').mockRejectedValue(new Error('db down'))
    try {
      const response = await post(base({ attachments: { images: [img(PNG)] } }))
      expect(response.status).toBe(500)
    } finally {
      spy.mockRestore()
    }
    expect(await gridFiles()).toBe(0)
  })

  test('קבלה (admission): תקציב מלא → 503 עם Retry-After, והתקציב משתחרר', async () => {
    const admission = createPluginReportAdmission({ maxInflightBytes: 10, minReservationBytes: 1, maxConcurrent: 1 })
    const held = admission.acquire(new Request('http://x', { method: 'POST', body: '{}', headers: { 'content-length': '2' } }))
    expect(held.release).toBeTypeOf('function')
    const busyRequest = new Request('http://localhost/api/plugin-reports', { method: 'POST', body: '{}', headers: { 'content-length': '2' } })
    const busy = await handlePluginReportPost(busyRequest, { admission, saveFile: saveFileToGridFS, deleteFile: deleteFileFromGridFS })
    expect(busy.status).toBe(503)
    expect(busy.headers.get('retry-after')).toBe('5')
    held.release()
    const ok = await handlePluginReportPost(
      new Request('http://localhost/api/plugin-reports', { method: 'POST', body: JSON.stringify(base()), headers: { 'content-length': '2' } }),
      { admission, saveFile: saveFileToGridFS, deleteFile: deleteFileFromGridFS },
    )
    expect(ok.status).toBe(200)
  })
})
