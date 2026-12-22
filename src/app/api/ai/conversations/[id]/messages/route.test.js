// @vitest-environment node
// שליחת הודעה בצ'אט ה-AI מול MongoDB אמיתי (mongodb-memory-server). בלי הבינארי — הבדיקות מדולגות.
// הסוכן עצמו (agent.js) מוחלף בריצה מדומה שמפרסמת אירועים ומשחררת את הנעילה, כמו המקור.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'

const { accessMock, agentMock, closeMock, logMock } = vi.hoisted(() => ({ accessMock: vi.fn(), agentMock: vi.fn(), closeMock: vi.fn(), logMock: vi.fn() }))
// השירותים האמיתיים, עטופים כדי שטסט יוכל להכשיל קריאה אחת (mockRejectedValueOnce)
vi.mock('@/lib/ai/approvalService', async (importOriginal) => {
  const orig = await importOriginal()
  closeMock.mockImplementation(orig.closeAwaitingApproval)
  return { ...orig, closeAwaitingApproval: closeMock }
})
vi.mock('@/lib/ai/audit', async (importOriginal) => {
  const orig = await importOriginal()
  logMock.mockImplementation(orig.logAiAction)
  return { ...orig, logAiAction: logMock }
})
vi.mock('@/lib/db', () => ({ default: vi.fn().mockResolvedValue(undefined) }))
vi.mock('next-auth', () => ({ getServerSession: vi.fn() }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/ai/access', async (importOriginal) => ({ ...(await importOriginal()), requireAiAccess: accessMock }))
vi.mock('@/lib/ai/agent', () => ({ runAgentTurn: agentMock }))
vi.mock('@/lib/ai/settings', () => ({
  getAiSettings: vi.fn().mockResolvedValue({ defaultSessionLimitUsd: 2, defaultWeeklyLimitUsd: 10, monthlyBudgetUsd: 100 }),
  getApiKey: vi.fn().mockReturnValue('sk-test'),
}))

import mongoose from 'mongoose'
import AiConversation from '@/models/AiConversation'
import AiMessage from '@/models/AiMessage'
import AiAttachment from '@/models/AiAttachment'
import AiUserLimit from '@/models/AiUserLimit'
import AiAuditLog from '@/models/AiAuditLog'
import AiUsage from '@/models/AiUsage'
import { startAiMongo } from '@/lib/ai/testing/mongo.js'
import { publish } from '@/lib/ai/runRegistry'
import { releaseRun } from '@/lib/ai/runLock'
import { createSseParser } from '@/lib/ai/sse'
import { AUTO_REJECTED_TEXT } from '@/lib/ai/actionResults'
import { POST } from './route'

vi.setConfig({ testTimeout: 30000 })

let db
beforeAll(async () => {
  db = await startAiMongo()
}, 120000)
afterAll(async () => {
  if (db && !db.skip) await db.stop()
})

const USER = { id: new mongoose.Types.ObjectId().toString(), name: 'ראובן', roles: ['admin'], isAdmin: true }
const OTHER = new mongoose.Types.ObjectId()

beforeEach(async (ctx) => {
  if (db.skip) return ctx.skip()
  await db.reset()
  accessMock.mockResolvedValue({ ok: true, user: USER })
  agentMock.mockReset()
  agentMock.mockImplementation(async ({ conversationId, runId }) => {
    publish(runId, 'run', { runId, conversationId })
    await releaseRun(conversationId, runId)
    publish(runId, 'done', { status: 'complete' })
  })
})

const send = (id, body) =>
  POST(new Request(`http://localhost/api/ai/conversations/${id}/messages`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }), {
    params: Promise.resolve({ id: String(id) }),
  })

async function readEvents(res) {
  const events = []
  const parser = createSseParser((e, d) => events.push([e, d]))
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    parser.push(dec.decode(value, { stream: true }))
  }
  return events
}

const newConversation = (extra = {}) => AiConversation.create({ createdBy: USER.id, createdByName: USER.name, ...extra })

describe('POST /api/ai/conversations/[id]/messages', () => {
  it('שומר את הודעת המשתמש, קובע כותרת זמנית, מזרים accepted → run → done ומשחרר את הנעילה', async () => {
    const c = await newConversation()
    const res = await send(c._id, { text: 'מה שלומך היום?', clientRequestId: 'req-1', model: 'claude-sonnet-5-5' })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toMatch(/text\/event-stream/)
    const events = await readEvents(res)
    expect(events.map(([e]) => e)).toEqual(['accepted', 'run', 'done'])
    const accepted = events[0][1]
    expect(accepted.userMessage).toMatchObject({ kind: 'user', text: 'מה שלומך היום?', userName: 'ראובן', seq: 0 })
    expect(accepted.conversation.title).toBe('מה שלומך היום?')
    expect(accepted.conversation.titleSource).toBe('pending')
    expect(agentMock).toHaveBeenCalledWith(expect.objectContaining({ conversationId: String(c._id), user: expect.objectContaining({ id: USER.id }), modelId: 'claude-sonnet-5-5' }))
    const conv = await AiConversation.findById(c._id).lean()
    expect(conv.activeRun).toBeNull()
    expect(conv.messageCount).toBe(1)
    expect(await AiAuditLog.countDocuments({ action: 'message.send' })).toBe(1)
  })

  it('כותרת זמנית רק בהודעה הראשונה, ולא דורסת כותרת ידנית', async () => {
    const c = await newConversation({ title: 'ידני', titleSource: 'manual' })
    await readEvents(await send(c._id, { text: 'שלום', clientRequestId: 'a' }))
    expect((await AiConversation.findById(c._id).lean()).title).toBe('ידני')
    const c2 = await newConversation()
    await readEvents(await send(c2._id, { text: 'ראשונה', clientRequestId: 'a' }))
    await readEvents(await send(c2._id, { text: 'שנייה', clientRequestId: 'b' }))
    expect((await AiConversation.findById(c2._id).lean()).title).toBe('ראשונה')
  })

  it('clientRequestId שכבר נשלח → 409 duplicate, בלי ריצה נוספת', async () => {
    const c = await newConversation()
    await readEvents(await send(c._id, { text: 'x', clientRequestId: 'dup' }))
    const res = await send(c._id, { text: 'x', clientRequestId: 'dup' })
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('duplicate')
    expect(agentMock).toHaveBeenCalledTimes(1)
  })

  it('ריצה פעילה בשיחה → 409 busy עם מי שמחזיק', async () => {
    const c = await newConversation({ activeRun: { runId: 'r', userId: OTHER, userName: 'שמעון', startedAt: new Date(), heartbeatAt: new Date() } })
    const res = await send(c._id, { text: 'x', clientRequestId: 'b1' })
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body).toMatchObject({ code: 'busy', holder: { userName: 'שמעון' } })
    expect(await AiMessage.countDocuments({ conversationId: c._id })).toBe(0)
  })

  it('מכסה שנחסמה → 429 quota; קלט שגוי → 400; שיחה שאינה קיימת → 404', async () => {
    const c = await newConversation()
    await AiUserLimit.create({ userId: USER.id, blocked: true })
    const res = await send(c._id, { text: 'x', clientRequestId: 'q' })
    expect(res.status).toBe(429)
    const body = await res.json()
    expect(body.code).toBe('quota')
    expect(body.quota.exceeded).toBe('blocked')
    expect((await send(c._id, { text: '', clientRequestId: 'q' })).status).toBe(400)
    expect((await send(new mongoose.Types.ObjectId(), { text: 'x', clientRequestId: 'q' })).status).toBe(404)
    expect((await send('nope', { text: 'x', clientRequestId: 'q' })).status).toBe(404)
  })

  it('תקרה חודשית שנוצלה → 429 budget', async () => {
    const c = await newConversation()
    await AiUsage.create({ userId: OTHER, userName: 'x', model: 'm', costUsd: 150 })
    const res = await send(c._id, { text: 'x', clientRequestId: 'bud' })
    expect(res.status).toBe(429)
    expect((await res.json()).code).toBe('budget')
  })

  it('פעולות שממתינות לאישור נדחות אוטומטית: tool_results (טיוטה + דחייה) לפני הודעת המשתמש', async () => {
    const c = await newConversation({ nextSeq: 2, messageCount: 2 })
    await AiMessage.create({ conversationId: c._id, seq: 0, kind: 'user', text: 'תקן', userId: USER.id, userName: USER.name })
    const draft = [{ type: 'tool_result', tool_use_id: 'toolu_read', content: 'file body' }]
    const pending = await AiMessage.create({
      conversationId: c._id,
      seq: 1,
      kind: 'assistant',
      status: 'awaiting_approval',
      content: [
        { type: 'tool_use', id: 'toolu_read', name: 'github_read_file', input: {} },
        { type: 'tool_use', id: 'toolu_w', name: 'github_commit_changes', input: {} },
      ],
      actions: [{ toolUseId: 'toolu_w', name: 'github_commit_changes', input: {}, preview: { repo: 'r' }, status: 'pending' }],
      toolResultsDraft: draft,
    })
    const events = await readEvents(await send(c._id, { text: 'בעצם לא', clientRequestId: 'ar' }))
    expect(events.map(([e]) => e)).toEqual(['accepted', 'message', 'message', 'run', 'done'])
    const after = await AiMessage.findById(pending._id).lean()
    expect(after.status).toBe('complete')
    expect(after.actions[0]).toMatchObject({ status: 'rejected', decidedByName: 'ראובן', result: { autoRejected: true } })
    const msgs = await AiMessage.find({ conversationId: c._id }).sort({ seq: 1 }).lean()
    expect(msgs.map((m) => m.kind)).toEqual(['user', 'assistant', 'tool_results', 'user'])
    expect(msgs[2].content).toEqual([...draft, { type: 'tool_result', tool_use_id: 'toolu_w', is_error: true, content: AUTO_REJECTED_TEXT }])
  })

  it('קבצים: רק של השולח ושעוד לא שויכו; שיוך להודעה אחרי שליחה', async () => {
    const c = await newConversation()
    const mine = await AiAttachment.create({ uploadedBy: USER.id, filename: 'a.txt', contentType: 'text/plain', kind: 'text', size: 3, gridfsId: new mongoose.Types.ObjectId(), extractedText: 'abc' })
    const theirs = await AiAttachment.create({ uploadedBy: OTHER, filename: 'b.txt', contentType: 'text/plain', kind: 'text', size: 3, gridfsId: new mongoose.Types.ObjectId(), extractedText: 'abc' })
    const bad = await send(c._id, { text: '', attachments: [String(theirs._id)], clientRequestId: 'f1' })
    expect(bad.status).toBe(400)
    const events = await readEvents(await send(c._id, { text: '', attachments: [String(mine._id)], clientRequestId: 'f2' }))
    const userMessage = events[0][1].userMessage
    expect(userMessage.attachments).toEqual([{ id: String(mine._id), filename: 'a.txt', kind: 'text', size: 3, contentType: 'text/plain' }])
    expect(events[0][1].conversation.title).toBe('a.txt')
    const linked = await AiAttachment.findById(mine._id).lean()
    expect(String(linked.messageId)).toBe(userMessage.id)
    // אותו קובץ שוב — כבר שויך
    expect((await send(c._id, { text: 'x', attachments: [String(mine._id)], clientRequestId: 'f3' })).status).toBe(400)
  })

  const newTextAttachment = (filename = 'a.txt') =>
    AiAttachment.create({ uploadedBy: USER.id, filename, contentType: 'text/plain', kind: 'text', size: 3, gridfsId: new mongoose.Types.ObjectId(), extractedText: 'abc' })

  /** שיחה שהתשובה האחרונה בה ממתינה לאישור (כך שהשליחה עוברת דרך closeAwaitingApproval) */
  async function conversationAwaitingApproval() {
    const c = await newConversation({ nextSeq: 2, messageCount: 2 })
    await AiMessage.create({ conversationId: c._id, seq: 0, kind: 'user', text: 'תקן', userId: USER.id, userName: USER.name })
    await AiMessage.create({
      conversationId: c._id,
      seq: 1,
      kind: 'assistant',
      status: 'awaiting_approval',
      content: [{ type: 'tool_use', id: 'toolu_w', name: 'github_commit_changes', input: {} }],
      actions: [{ toolUseId: 'toolu_w', name: 'github_commit_changes', input: {}, preview: { repo: 'r' }, status: 'pending' }],
    })
    return c
  }

  it('כישלון אחרי שיוך הקבצים ולפני שמירת ההודעה: השיוך מבוטל (בלי מחיקה), הנעילה משתחררת ושליחה חוזרת מצליחה', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const c = await conversationAwaitingApproval()
      const att = await newTextAttachment()
      closeMock.mockRejectedValueOnce(new Error('db write failed'))
      const res = await send(c._id, { text: 'עם קובץ', attachments: [String(att._id)], clientRequestId: 'fail-1' })
      expect(res.status).toBe(500)
      expect(agentMock).not.toHaveBeenCalled()
      expect(await AiMessage.countDocuments({ conversationId: c._id, kind: 'user' })).toBe(1)
      const unlinked = await AiAttachment.findById(att._id).lean()
      expect(unlinked).toMatchObject({ messageId: null, conversationId: null })
      expect((await AiConversation.findById(c._id).lean()).activeRun).toBeNull()

      // אותו קובץ נשלח שוב — עובר ומשויך להודעה החדשה
      const events = await readEvents(await send(c._id, { text: 'עם קובץ', attachments: [String(att._id)], clientRequestId: 'fail-2' }))
      expect(events[0][0]).toBe('accepted')
      const userMessage = events[0][1].userMessage
      expect(String((await AiAttachment.findById(att._id).lean()).messageId)).toBe(userMessage.id)
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('כישלון אחרי שמירת ההודעה (רישום ביומן): הקבצים נשארים משויכים להודעה שנשמרה', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const c = await newConversation()
      const att = await newTextAttachment()
      logMock.mockRejectedValueOnce(new Error('audit failed'))
      const res = await send(c._id, { text: 'עם קובץ', attachments: [String(att._id)], clientRequestId: 'log-1' })
      expect(res.status).toBe(500)
      expect(agentMock).not.toHaveBeenCalled()
      const saved = await AiMessage.findOne({ conversationId: c._id, kind: 'user' }).lean()
      expect(saved.attachments.map(String)).toEqual([String(att._id)])
      const linked = await AiAttachment.findById(att._id).lean()
      expect(String(linked.messageId)).toBe(String(saved._id))
      expect(String(linked.conversationId)).toBe(String(c._id))
      expect((await AiConversation.findById(c._id).lean()).activeRun).toBeNull()
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('retry: בלי הודעת משתמש חדשה; בשיחה בלי הודעות → 400', async () => {
    const empty = await newConversation()
    expect((await send(empty._id, { retry: true, clientRequestId: 'r0' })).status).toBe(400)
    const c = await newConversation()
    await readEvents(await send(c._id, { text: 'שאלה', clientRequestId: 'r1' }))
    const events = await readEvents(await send(c._id, { retry: true, clientRequestId: 'r2' }))
    expect(events[0][0]).toBe('accepted')
    expect(events[0][1].userMessage).toBeUndefined()
    expect(await AiMessage.countDocuments({ conversationId: c._id, kind: 'user' })).toBe(1)
    expect(agentMock).toHaveBeenCalledTimes(2)
  })
})
