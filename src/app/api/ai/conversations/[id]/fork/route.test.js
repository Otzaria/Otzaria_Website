// @vitest-environment node
// הסתעפות שיחה מול MongoDB אמיתי (mongodb-memory-server). בלי הבינארי — מדולג.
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
import { POST } from './route'
import { GET as exportGET } from '../export/route'

vi.setConfig({ testTimeout: 30000 })

let db
beforeAll(async () => {
  db = await startAiMongo()
}, 120000)
afterAll(async () => {
  if (db && !db.skip) await db.stop()
})

const USER = { id: new mongoose.Types.ObjectId().toString(), name: 'דן', roles: ['developer'], isAdmin: false }

beforeEach(async (ctx) => {
  if (db.skip) return ctx.skip()
  await db.reset()
  accessMock.mockResolvedValue({ ok: true, user: USER })
})

const fork = (id, body) =>
  POST(new Request(`http://localhost/api/ai/conversations/${id}/fork`, { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ id: String(id) }) })

async function setup() {
  const c = await AiConversation.create({ createdBy: USER.id, createdByName: 'רחל', title: 'מקור', titleSource: 'auto', messageCount: 3, nextSeq: 5 })
  const add = (seq, kind, extra = {}) => AiMessage.create({ conversationId: c._id, seq, kind, userName: 'רחל', text: `${kind}-${seq}`, ...extra })
  const msgs = [
    await add(0, 'user'),
    await add(1, 'assistant', { content: [{ type: 'tool_use', id: 't1', name: 'github_read_file', input: {} }] }),
    await add(2, 'tool_results', { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'x' }] }),
    await add(3, 'assistant', { content: [{ type: 'text', text: 'תשובה' }] }),
    await add(4, 'user'),
  ]
  return { c, msgs }
}

describe('POST /api/ai/conversations/[id]/fork', () => {
  it('מתשובה: עד סוף תור ה-AI, עם הפניה למקור, forkCount++ ותיעוד ביומן', async () => {
    const { c, msgs } = await setup()
    const res = await fork(c._id, { messageId: String(msgs[1]._id) })
    expect(res.status).toBe(201)
    const { conversation } = await res.json()
    expect(conversation).toMatchObject({ title: 'הסתעפות: מקור', createdByName: 'דן', messageCount: 3, forkedFrom: { conversationId: String(c._id), messageId: String(msgs[1]._id), title: 'מקור' } })
    const copied = await AiMessage.find({ conversationId: conversation.id }).sort({ seq: 1 }).lean()
    expect(copied.map((m) => [m.seq, m.kind, String(m.copiedFrom)])).toEqual(msgs.slice(0, 4).map((m, i) => [i, m.kind, String(m._id)]))
    expect((await AiConversation.findById(conversation.id).lean()).nextSeq).toBe(4)
    expect((await AiConversation.findById(c._id).lean()).forkCount).toBe(1)
    expect(await AiAuditLog.countDocuments({ action: 'conversation.fork' })).toBe(1)
  })

  it('inclusive: false מההודעה הראשונה — שיחה ריקה (עריכת ההודעה הראשונה); הודעה זרה → 404', async () => {
    const { c, msgs } = await setup()
    const res = await fork(c._id, { messageId: String(msgs[0]._id), inclusive: false })
    expect(res.status).toBe(201)
    const { conversation } = await res.json()
    expect(conversation.messageCount).toBe(0)
    expect(await AiMessage.countDocuments({ conversationId: conversation.id })).toBe(0)
    expect((await fork(c._id, { messageId: String(new mongoose.Types.ObjectId()) })).status).toBe(404)
    expect((await fork(c._id, { messageId: 'x' })).status).toBe(400)
  })
})

describe('GET /api/ai/conversations/[id]/export', () => {
  it('Markdown להורדה עם שם קובץ בטוח, בלי הודעות tool_results', async () => {
    const { c } = await setup()
    const res = await exportGET(new Request('http://localhost/x'), { params: Promise.resolve({ id: String(c._id) }) })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/markdown; charset=utf-8')
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename="____.md"; filename*=UTF-8''${encodeURIComponent('מקור.md')}`)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const md = await res.text()
    expect(md.startsWith('# מקור')).toBe(true)
    expect(md).toContain('תשובה')
    expect(md).not.toContain('tool_results-2')
    expect(await AiAuditLog.countDocuments({ action: 'conversation.export' })).toBe(1)
  })
})
