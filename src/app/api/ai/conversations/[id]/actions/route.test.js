// @vitest-environment node
// הכרעה באישורי פעולות כתיבה בצ'אט ה-AI מול MongoDB אמיתי (mongodb-memory-server). בלי הבינארי — מדולג.
// הביצוע בגיטהאב (executeWriteAction) והסוכן (agent.js) מוחלפים בדמה.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'

const { accessMock, agentMock, executeMock } = vi.hoisted(() => ({ accessMock: vi.fn(), agentMock: vi.fn(), executeMock: vi.fn() }))
vi.mock('@/lib/db', () => ({ default: vi.fn().mockResolvedValue(undefined) }))
vi.mock('next-auth', () => ({ getServerSession: vi.fn() }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/ai/access', async (importOriginal) => ({ ...(await importOriginal()), requireAiAccess: accessMock }))
vi.mock('@/lib/ai/agent', () => ({ runAgentTurn: agentMock }))
vi.mock('@/lib/ai/githubTools', () => ({ executeWriteAction: executeMock }))
vi.mock('@/lib/ai/settings', () => ({
  getAiSettings: vi.fn().mockResolvedValue({ defaultSessionLimitUsd: 2, defaultWeeklyLimitUsd: 10, monthlyBudgetUsd: 100 }),
}))

import mongoose from 'mongoose'
import AiConversation from '@/models/AiConversation'
import AiMessage from '@/models/AiMessage'
import AiAuditLog from '@/models/AiAuditLog'
import AiUserLimit from '@/models/AiUserLimit'
import { startAiMongo } from '@/lib/ai/testing/mongo.js'
import { publish } from '@/lib/ai/runRegistry'
import { releaseRun } from '@/lib/ai/runLock'
import { createSseParser } from '@/lib/ai/sse'
import { REJECTED_TEXT } from '@/lib/ai/actionResults'
import { POST } from './route'

vi.setConfig({ testTimeout: 30000 })

let db
beforeAll(async () => {
  db = await startAiMongo()
}, 120000)
afterAll(async () => {
  if (db && !db.skip) await db.stop()
})

const USER = { id: new mongoose.Types.ObjectId().toString(), name: 'לוי', roles: ['developer'], isAdmin: false }

beforeEach(async (ctx) => {
  if (db.skip) return ctx.skip()
  await db.reset()
  accessMock.mockResolvedValue({ ok: true, user: USER })
  executeMock.mockReset()
  executeMock.mockResolvedValue({ ok: true, result: { commitSha: 'abc1234', branch: 'ai/x', newBranch: true, url: 'https://github.com/c' }, summary: 'Committed abc1234 to repo@ai/x' })
  agentMock.mockReset()
  agentMock.mockImplementation(async ({ conversationId, runId }) => {
    publish(runId, 'run', { runId, conversationId })
    await releaseRun(conversationId, runId)
    publish(runId, 'done', { status: 'complete' })
  })
})

const decide = (id, body) =>
  POST(new Request(`http://localhost/api/ai/conversations/${id}/actions`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }), {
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

/** שיחה עם תשובה שממתינה לשתי פעולות */
async function setup() {
  const c = await AiConversation.create({ createdBy: USER.id, createdByName: USER.name, nextSeq: 2, messageCount: 2 })
  await AiMessage.create({ conversationId: c._id, seq: 0, kind: 'user', text: 'תקן ופתח PR', userId: USER.id, userName: USER.name })
  const m = await AiMessage.create({
    conversationId: c._id,
    seq: 1,
    kind: 'assistant',
    status: 'awaiting_approval',
    model: 'claude-opus-5-5',
    content: [
      { type: 'tool_use', id: 'toolu_r', name: 'github_read_file', input: {} },
      { type: 'tool_use', id: 'toolu_c', name: 'github_commit_changes', input: { repo: 'r' } },
      { type: 'tool_use', id: 'toolu_p', name: 'github_create_pull_request', input: { repo: 'r' } },
    ],
    actions: [
      { toolUseId: 'toolu_c', name: 'github_commit_changes', input: { repo: 'r' }, preview: { repo: 'r', headSha: 'c0ffee1' }, status: 'pending' },
      { toolUseId: 'toolu_p', name: 'github_create_pull_request', input: { repo: 'r' }, preview: { repo: 'r' }, status: 'pending' },
    ],
    toolResultsDraft: [{ type: 'tool_result', tool_use_id: 'toolu_r', content: 'body' }],
  })
  return { c, m }
}

describe('POST /api/ai/conversations/[id]/actions', () => {
  it('אישור פעולה ראשונה: ביצוע, decided, ואז done עם awaiting_approval; הנעילה משתחררת', async () => {
    const { c, m } = await setup()
    const events = await readEvents(await decide(c._id, { messageId: String(m._id), toolUseId: 'toolu_c', decision: 'approve' }))
    expect(events.map(([e]) => e)).toEqual(['accepted', 'decided', 'done'])
    expect(events[2][1]).toEqual({ status: 'awaiting_approval' })
    const action = events[1][1].message.actions[0]
    expect(action).toMatchObject({ status: 'done', decidedByName: 'לוי', result: { commitSha: 'abc1234', summary: 'Committed abc1234 to repo@ai/x' } })
    // התצוגה השמורה (עם headSha) עוברת לביצוע — ענף שהשתנה מאז האישור נכשל שם
    expect(executeMock).toHaveBeenCalledWith('github_commit_changes', { repo: 'r' }, expect.any(Object), { expected: { repo: 'r', headSha: 'c0ffee1' } })
    expect(agentMock).not.toHaveBeenCalled()
    expect((await AiConversation.findById(c._id).lean()).activeRun).toBeNull()
    expect(await AiAuditLog.countDocuments({ action: 'github.approve', 'details.repo': 'r', 'details.status': 'done' })).toBe(1)
  })

  it('הכרעה אחרונה (דחייה): tool_results עם הטיוטה והתוצאות, ההודעה complete, והסוכן ממשיך באותו זרם', async () => {
    const { c, m } = await setup()
    await readEvents(await decide(c._id, { messageId: String(m._id), toolUseId: 'toolu_c', decision: 'approve' }))
    const events = await readEvents(await decide(c._id, { messageId: String(m._id), toolUseId: 'toolu_p', decision: 'reject' }))
    expect(events.map(([e]) => e)).toEqual(['accepted', 'decided', 'message', 'run', 'done'])
    expect(events[1][1].message.status).toBe('complete')
    expect(events[2][1].message.kind).toBe('tool_results')
    const tr = await AiMessage.findOne({ conversationId: c._id, kind: 'tool_results' }).lean()
    expect(tr.content).toEqual([
      { type: 'tool_result', tool_use_id: 'toolu_r', content: 'body' },
      { type: 'tool_result', tool_use_id: 'toolu_c', content: 'Committed abc1234 to repo@ai/x' },
      { type: 'tool_result', tool_use_id: 'toolu_p', is_error: true, content: REJECTED_TEXT },
    ])
    expect(tr.seq).toBe(2)
    expect(agentMock).toHaveBeenCalledWith(expect.objectContaining({ conversationId: String(c._id), modelId: 'claude-opus-5-5' }))
    expect(executeMock).toHaveBeenCalledTimes(1)
    expect(await AiAuditLog.countDocuments({ action: 'github.reject' })).toBe(1)
  })

  it('הכרעה כפולה → 409 already_decided, בלי ביצוע נוסף', async () => {
    const { c, m } = await setup()
    await readEvents(await decide(c._id, { messageId: String(m._id), toolUseId: 'toolu_c', decision: 'approve' }))
    const res = await decide(c._id, { messageId: String(m._id), toolUseId: 'toolu_c', decision: 'approve' })
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('already_decided')
    expect(executeMock).toHaveBeenCalledTimes(1)
  })

  it('שני אישורים מקבילים לאותה פעולה — רק אחד מבוצע', async () => {
    const { c, m } = await setup()
    const body = { messageId: String(m._id), toolUseId: 'toolu_c', decision: 'approve' }
    const results = await Promise.all([decide(c._id, body), decide(c._id, body)])
    const streams = results.filter((r) => r.status === 200)
    await Promise.all(streams.map(readEvents))
    expect(streams).toHaveLength(1)
    expect(results.find((r) => r.status !== 200).status).toBe(409)
    expect(executeMock).toHaveBeenCalledTimes(1)
  })

  it('ביצוע שנכשל — failed עם error; מכסה שנחסמה — ההודעה נסגרת אבל הסוכן לא ממשיך', async () => {
    const { c, m } = await setup()
    executeMock.mockResolvedValueOnce({ ok: false, error: 'Branch ai/x moved' })
    await AiUserLimit.create({ userId: USER.id, blocked: true })
    await readEvents(await decide(c._id, { messageId: String(m._id), toolUseId: 'toolu_c', decision: 'approve' }))
    const events = await readEvents(await decide(c._id, { messageId: String(m._id), toolUseId: 'toolu_p', decision: 'reject' }))
    expect(events.map(([e]) => e)).toEqual(['accepted', 'decided', 'message', 'error', 'done'])
    expect(events[4][1]).toEqual({ status: 'error' })
    expect(events[1][1].message.actions[0]).toMatchObject({ status: 'failed', result: { error: 'Branch ai/x moved' } })
    expect(agentMock).not.toHaveBeenCalled()
    expect((await AiConversation.findById(c._id).lean()).activeRun).toBeNull()
    const tr = await AiMessage.findOne({ conversationId: c._id, kind: 'tool_results' }).lean()
    expect(tr.content[1]).toEqual({ type: 'tool_result', tool_use_id: 'toolu_c', is_error: true, content: 'The action failed: Branch ai/x moved' })
  })

  it('שגיאות קלט: מזהים שגויים → 400/404, פעולה שאינה קיימת → 404, ריצה פעילה → 409 busy', async () => {
    const { c, m } = await setup()
    expect((await decide(c._id, { messageId: String(m._id), toolUseId: 'toolu_c', decision: 'later' })).status).toBe(400)
    expect((await decide(c._id, { messageId: String(m._id), toolUseId: 'toolu_zzz', decision: 'approve' })).status).toBe(404)
    expect((await decide(c._id, { messageId: String(new mongoose.Types.ObjectId()), toolUseId: 'toolu_c', decision: 'approve' })).status).toBe(404)
    await AiConversation.updateOne({ _id: c._id }, { $set: { activeRun: { runId: 'x', userName: 'אחר', startedAt: new Date(), heartbeatAt: new Date() } } })
    const busy = await decide(c._id, { messageId: String(m._id), toolUseId: 'toolu_c', decision: 'approve' })
    expect(busy.status).toBe(409)
    expect((await busy.json()).code).toBe('busy')
    expect((await AiMessage.findById(m._id).lean()).actions[0].status).toBe('pending')
  })
})
