// @vitest-environment node
// רשימת השיחות (חיפוש ודפדוף), יצירה, קריאה ושינוי שם — מול MongoDB אמיתי (mongodb-memory-server). בלי הבינארי — מדולג.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'

const { accessMock } = vi.hoisted(() => ({ accessMock: vi.fn() }))
vi.mock('@/lib/db', () => ({ default: vi.fn().mockResolvedValue(undefined) }))
vi.mock('next-auth', () => ({ getServerSession: vi.fn() }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/ai/access', async (importOriginal) => ({ ...(await importOriginal()), requireAiAccess: accessMock }))

import mongoose from 'mongoose'
import AiConversation from '@/models/AiConversation'
import AiMessage from '@/models/AiMessage'
import AiAuditLog from '@/models/AiAuditLog'
import { startAiMongo } from '@/lib/ai/testing/mongo.js'
import { GET as listGET, POST as createPOST } from './route'
import { GET as oneGET, PATCH } from './[id]/route'

vi.setConfig({ testTimeout: 30000 })

let db
beforeAll(async () => {
  db = await startAiMongo()
}, 120000)
afterAll(async () => {
  if (db && !db.skip) await db.stop()
})

const USER = { id: new mongoose.Types.ObjectId().toString(), name: 'נפתלי', roles: ['admin'], isAdmin: true }

beforeEach(async (ctx) => {
  if (db.skip) return ctx.skip()
  await db.reset()
  accessMock.mockResolvedValue({ ok: true, user: USER })
})

const list = async (query = '') => {
  const res = await listGET(new Request(`http://localhost/api/ai/conversations${query}`))
  return { status: res.status, body: await res.json() }
}

describe('GET/POST /api/ai/conversations', () => {
  it('דפדוף יציב לפי lastMessageAt ואז _id, 40 בעמוד, בלי שיחות ריקות', async () => {
    const same = new Date('2026-12-01T10:00:00Z')
    const docs = []
    for (let i = 0; i < 45; i++) docs.push({ createdBy: USER.id, createdByName: 'x', title: `שיחה ${i}`, messageCount: 1, lastMessageAt: i < 10 ? same : new Date(same.getTime() + i * 1000) })
    docs.push({ createdBy: USER.id, createdByName: 'x', title: 'ריקה', messageCount: 0, lastMessageAt: new Date('2027-01-01') })
    await AiConversation.insertMany(docs)
    const first = await list()
    expect(first.status).toBe(200)
    expect(first.body.conversations).toHaveLength(40)
    expect(first.body.conversations[0].title).toBe('שיחה 44')
    expect(first.body.nextCursor).toEqual(expect.any(String))
    const second = await list(`?cursor=${first.body.nextCursor}`)
    expect(second.body.conversations).toHaveLength(5)
    expect(second.body.nextCursor).toBeNull()
    const all = [...first.body.conversations, ...second.body.conversations].map((c) => c.id)
    expect(new Set(all).size).toBe(45)
    expect((await list('?cursor=@@')).status).toBe(400)
  })

  it('חיפוש בכותרת, בשם הפותח ובטקסט ההודעות (עם קטע), ותווים מיוחדים מוברחים', async () => {
    const [a, b, c] = await AiConversation.insertMany([
      { createdBy: USER.id, createdByName: 'שרה', title: 'תיקון בעורך', messageCount: 1 },
      { createdBy: USER.id, createdByName: 'רבקה', title: 'כללי', messageCount: 1 },
      { createdBy: USER.id, createdByName: 'לאה', title: 'אחר (a+b)', messageCount: 1 },
    ])
    await AiMessage.create({ conversationId: b._id, seq: 0, kind: 'user', text: 'איך מתקנים את הבאג בעורך הספרים שלנו?' })
    const byTitle = await list(`?q=${encodeURIComponent('תיקון')}`)
    expect(byTitle.body.conversations.map((x) => x.id)).toEqual([String(a._id)])
    const byName = await list(`?q=${encodeURIComponent('רבקה')}`)
    expect(byName.body.conversations.map((x) => x.id)).toEqual([String(b._id)])
    const byText = await list(`?q=${encodeURIComponent('הבאג')}`)
    expect(byText.body.conversations).toHaveLength(1)
    expect(byText.body.conversations[0].snippet).toContain('הבאג')
    const special = await list(`?q=${encodeURIComponent('(a+b)')}`)
    expect(special.body.conversations.map((x) => x.id)).toEqual([String(c._id)])
    expect((await list(`?q=${encodeURIComponent('.*')}`)).body.conversations).toHaveLength(0)
  })

  it('יצירה: 201 עם titleSource pending (או manual עם כותרת), ותיעוד ביומן', async () => {
    const res = await createPOST(new Request('http://localhost/api/ai/conversations', { method: 'POST' }))
    expect(res.status).toBe(201)
    const { conversation } = await res.json()
    expect(conversation).toMatchObject({ title: 'שיחה חדשה', titleSource: 'pending', createdByName: 'נפתלי', messageCount: 0 })
    const named = await (await createPOST(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify({ title: ' בדיקה ' }) }))).json()
    expect(named.conversation).toMatchObject({ title: 'בדיקה', titleSource: 'manual' })
    expect((await createPOST(new Request('http://localhost/x', { method: 'POST', body: '{bad' }))).status).toBe(400)
    expect(await AiAuditLog.countDocuments({ action: 'conversation.create' })).toBe(2)
  })
})

describe('GET/PATCH /api/ai/conversations/[id]', () => {
  it('קריאה עם הודעות והסתעפויות; שינוי שם עם תיעוד השם הקודם', async () => {
    const c = await AiConversation.create({ createdBy: USER.id, createdByName: 'x', title: 'ישן', messageCount: 1 })
    const m = await AiMessage.create({ conversationId: c._id, seq: 0, kind: 'user', text: 'שלום' })
    await AiConversation.create({ createdBy: USER.id, createdByName: 'y', title: 'ענף', forkedFrom: { conversationId: c._id, messageId: m._id, title: 'ישן' } })
    const params = { params: Promise.resolve({ id: String(c._id) }) }
    const got = await (await oneGET(new Request('http://localhost/x'), params)).json()
    expect(got.messages.map((x) => x.text)).toEqual(['שלום'])
    expect(got.forks).toEqual([expect.objectContaining({ title: 'ענף', createdByName: 'y', forkedFromMessageId: String(m._id) })])

    const res = await PATCH(new Request('http://localhost/x', { method: 'PATCH', body: JSON.stringify({ title: 'חדש' }) }), { params: Promise.resolve({ id: String(c._id) }) })
    expect(res.status).toBe(200)
    expect((await res.json()).conversation).toMatchObject({ title: 'חדש', titleSource: 'manual' })
    expect(await AiAuditLog.findOne({ action: 'conversation.rename' }).lean()).toMatchObject({ details: { from: 'ישן', to: 'חדש' } })
    const empty = await PATCH(new Request('http://localhost/x', { method: 'PATCH', body: JSON.stringify({ title: '  ' }) }), { params: Promise.resolve({ id: String(c._id) }) })
    expect(empty.status).toBe(400)
    const missing = await oneGET(new Request('http://localhost/x'), { params: Promise.resolve({ id: String(new mongoose.Types.ObjectId()) }) })
    expect(missing.status).toBe(404)
  })
})
