// @vitest-environment node
// זרם הצופים (/events) מול MongoDB אמיתי (mongodb-memory-server). בלי הבינארי — מדולג.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'

const { accessMock } = vi.hoisted(() => ({ accessMock: vi.fn() }))
vi.mock('@/lib/db', () => ({ default: vi.fn().mockResolvedValue(undefined) }))
vi.mock('next-auth', () => ({ getServerSession: vi.fn() }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/ai/access', async (importOriginal) => ({ ...(await importOriginal()), requireAiAccess: accessMock }))

import mongoose from 'mongoose'
import AiConversation from '@/models/AiConversation'
import AiMessage from '@/models/AiMessage'
import { startAiMongo } from '@/lib/ai/testing/mongo.js'
import { createSseParser } from '@/lib/ai/sse'
import { GET } from './route'
import { GET as getConversation } from '../route'
import { recoverStaleRun, STALE_MS } from '@/lib/ai/runLock'

vi.setConfig({ testTimeout: 30000 })

let db
beforeAll(async () => {
  db = await startAiMongo()
}, 120000)
afterAll(async () => {
  if (db && !db.skip) await db.stop()
})

const USER = { id: new mongoose.Types.ObjectId().toString(), name: 'יהודה', roles: ['admin'], isAdmin: true }

beforeEach(async (ctx) => {
  if (db.skip) return ctx.skip()
  await db.reset()
  accessMock.mockResolvedValue({ ok: true, user: USER })
})

/** פותח את הזרם ומחזיר פונקציה שמחכה עד שמתקבלים אירועים שעונים על תנאי */
function open(id, since) {
  const ac = new AbortController()
  const url = `http://localhost/api/ai/conversations/${id}/events${since ? `?since=${encodeURIComponent(since)}` : ''}`
  const resPromise = GET(new Request(url, { signal: ac.signal }), { params: Promise.resolve({ id: String(id) }) })
  const events = []
  const parser = createSseParser((e, d) => events.push([e, d]))
  let reader
  const dec = new TextDecoder()
  async function until(pred) {
    if (!reader) reader = (await resPromise).body.getReader()
    while (!pred(events)) {
      const { value, done } = await reader.read()
      if (done) break
      parser.push(dec.decode(value, { stream: true }))
    }
    return events
  }
  return { resPromise, until, abort: () => ac.abort(), events }
}

describe('GET /api/ai/conversations/[id]/events', () => {
  async function interruptedConversation() {
    const heartbeatAt = new Date(Date.now() - STALE_MS - 1000)
    const c = await AiConversation.create({
      createdBy: USER.id, createdByName: USER.name,
      activeRun: { runId: 'interrupted', userId: USER.id, userName: USER.name, startedAt: heartbeatAt, heartbeatAt },
    })
    await AiMessage.create({ conversationId: c._id, seq: 0, kind: 'assistant', runId: 'interrupted', status: 'streaming', text: 'נשמר לפני האתחול' })
    return c
  }

  it('קריאת שיחה משחררת ריצה שנקטעה ומאפשרת לממשק לנסות שוב בלי שליחה מוסתרת', async () => {
    const c = await interruptedConversation()
    const res = await getConversation(new Request('http://localhost/x'), { params: Promise.resolve({ id: String(c._id) }) })
    const data = await res.json()
    expect(data.conversation.activeRun).toBeNull()
    expect(data.messages[0]).toMatchObject({ status: 'error', text: 'נשמר לפני האתחול', error: expect.stringContaining('נקטעה') })
  })

  it('גם צופה שכבר מחובר מקבל סיום לריצה שנקטעה', async () => {
    const c = await interruptedConversation()
    const feed = open(c._id)
    try {
      await feed.until((ev) => ev.some(([e, d]) => e === 'message' && d.message.status === 'error'))
      expect(feed.events.find(([e]) => e === 'conversation')[1].conversation.activeRun).toBeNull()
    } finally {
      feed.abort()
    }
  })

  it('צילום ישן לא משחרר נעילה שהתחדשה מאז ולא סוגר את ההודעה שלה', async () => {
    const c = await interruptedConversation()
    await AiConversation.updateOne({ _id: c._id }, { $set: { 'activeRun.heartbeatAt': new Date() } })
    expect(await recoverStaleRun(c._id, c.activeRun)).toBe(false)
    expect((await AiConversation.findById(c._id).lean()).activeRun.runId).toBe('interrupted')
    expect((await AiMessage.findOne({ conversationId: c._id }).lean()).status).toBe('streaming')
  })

  it('שולח את השיחה ואת ההודעות, ואחר כך רק עדכונים חדשים', async () => {
    const c = await AiConversation.create({ createdBy: USER.id, createdByName: USER.name, title: 'צפייה', messageCount: 2, nextSeq: 2 })
    await AiMessage.create({ conversationId: c._id, seq: 0, kind: 'user', text: 'שאלה', userName: 'יהודה' })
    const reply = await AiMessage.create({ conversationId: c._id, seq: 1, kind: 'assistant', status: 'streaming', text: 'תשו' })
    const feed = open(c._id)
    const res = await feed.resPromise
    expect(res.headers.get('content-type')).toMatch(/text\/event-stream/)
    await feed.until((ev) => ev.filter(([e]) => e === 'message').length >= 2)
    expect(feed.events[0]).toEqual(['conversation', expect.objectContaining({ conversation: expect.objectContaining({ title: 'צפייה' }) })])
    expect(feed.events.filter(([e]) => e === 'message').map(([, d]) => d.message.seq)).toEqual([0, 1])

    await AiMessage.updateOne({ _id: reply._id }, { $set: { text: 'תשובה מלאה' } })
    await feed.until((ev) => ev.some(([e, d]) => e === 'message' && d.message.text === 'תשובה מלאה'))
    // בלי כפילויות של אותה גרסה (גם עם חלון החפיפה)
    const versions = feed.events.filter(([e]) => e === 'message').map(([, d]) => `${d.message.id}@${d.message.updatedAt}`)
    expect(new Set(versions).size).toBe(versions.length)
    feed.abort()
  })

  it('since: רק הודעות שעודכנו מאז; since שגוי → 400; שיחה שאינה קיימת → 404', async () => {
    const c = await AiConversation.create({ createdBy: USER.id, createdByName: USER.name })
    await AiMessage.create({ conversationId: c._id, seq: 0, kind: 'user', text: 'ישנה', updatedAt: new Date('2026-01-01T00:00:00Z'), createdAt: new Date('2026-01-01T00:00:00Z') })
    const sinceIso = new Date(Date.now() - 60_000).toISOString()
    await AiMessage.collection.updateOne({ conversationId: c._id }, { $set: { updatedAt: new Date('2026-01-01T00:00:00Z') } })
    await AiMessage.create({ conversationId: c._id, seq: 1, kind: 'user', text: 'חדשה' })
    const feed = open(c._id, sinceIso)
    await feed.until((ev) => ev.some(([e]) => e === 'message'))
    // סבב נוסף כדי לוודא שהישנה לא מגיעה
    await new Promise((r) => setTimeout(r, 1200))
    feed.abort()
    await feed.until(() => false)
    expect(feed.events.filter(([e]) => e === 'message').map(([, d]) => d.message.text)).toEqual(['חדשה'])

    const bad = await GET(new Request(`http://localhost/api/ai/conversations/${c._id}/events?since=xyz`), { params: Promise.resolve({ id: String(c._id) }) })
    expect(bad.status).toBe(400)
    const missing = await GET(new Request('http://localhost/x'), { params: Promise.resolve({ id: String(new mongoose.Types.ObjectId()) }) })
    expect(missing.status).toBe(404)
  })
})
