// שלושת ה-routes של שירות הקליטה: כבויים כברירת מחדל (404 לפני סשן/סוד/גוף/מסד), ומופעלים רק עם OTZ_INGEST_ROUTE_ENABLED.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const h = vi.hoisted(() => ({
  getServerSession: vi.fn(async () => null),
  runtime: vi.fn(),
  service: { receiveWebhook: vi.fn(), processInbox: vi.fn(), drain: vi.fn(), reconcile: vi.fn(), health: vi.fn(), setKill: vi.fn() },
}))
vi.mock('next-auth', () => ({ getServerSession: h.getServerSession }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/ingest/serverDeps', () => ({ getIngestRuntime: h.runtime }))

import { POST as webhookPOST } from './webhook/route'
import { GET as controlGET, POST as controlPOST } from './control/route'
import { GET as cronGET, POST as cronPOST } from '../cron/ingest-sync/route'

import { computeSignature } from '@/lib/ingest/signature'
const WEBHOOK_SECRET = 'review-webhook-secret-0123456789'
const signedWebhook = (body = '{}', headers = {}) => new Request('https://otzaria.org/api/ingest/webhook', { method: 'POST', body, headers: { 'x-hub-signature-256': computeSignature(WEBHOOK_SECRET, body), ...headers } })

const URL_BASE = 'https://otzaria.org'
const cronReq = (task, auth) => new Request(`${URL_BASE}/api/cron/ingest-sync${task ? `?task=${task}` : ''}`, { method: 'POST', headers: auth ? { authorization: `Bearer ${auth}` } : {} })

beforeEach(() => {
  process.env.OTZ_INGEST_WEBHOOK_SECRET = WEBHOOK_SECRET
  vi.clearAllMocks()
  h.runtime.mockResolvedValue({ service: h.service, hasGithub: true, canWrite: false })
})
afterEach(() => { delete process.env.OTZ_INGEST_ROUTE_ENABLED; delete process.env.CRON_SECRET; delete process.env.OTZ_INGEST_WEBHOOK_SECRET })

describe('מתג כבוי (ברירת מחדל)', () => {
  test('כל ה-routes מחזירים 404 בלי לגעת בסשן, בשירות או במסד', async () => {
    process.env.CRON_SECRET = 'cron-secret-for-tests'
    const responses = [
      await webhookPOST(signedWebhook()),
      await controlGET(),
      await controlPOST(new Request(`${URL_BASE}/api/ingest/control`, { method: 'POST', body: JSON.stringify({ action: 'kill' }) })),
      await cronGET(cronReq('tick', 'cron-secret-for-tests')),
      await cronPOST(cronReq('tick', 'cron-secret-for-tests')),
    ]
    expect(responses.map((r) => r.status)).toEqual([404, 404, 404, 404, 404])
    expect(h.getServerSession).not.toHaveBeenCalled()
    expect(h.runtime).not.toHaveBeenCalled()
  })

  test('ערכים שאינם true/1 אינם מפעילים', async () => {
    for (const v of ['', 'false', '0', 'yes']) {
      process.env.OTZ_INGEST_ROUTE_ENABLED = v
      expect((await webhookPOST(signedWebhook())).status).toBe(404)
    }
    expect(h.runtime).not.toHaveBeenCalled()
  })
})

describe('webhook (מתג דלוק)', () => {
  beforeEach(() => { process.env.OTZ_INGEST_ROUTE_ENABLED = 'true' })

  test('מעביר את הגוף הגולמי והכותרות לשירות ומחזיר את התשובה שלו', async () => {
    h.service.receiveWebhook.mockResolvedValue({ status: 202, body: { status: 'accepted' } })
    const raw = '{"zen":"x"}'
    const res = await webhookPOST(signedWebhook(raw, { 'x-github-event': 'ping' }))
    expect(res.status).toBe(202)
    expect(await res.json()).toEqual({ status: 'accepted' })
    const arg = h.service.receiveWebhook.mock.calls[0][0]
    expect(Buffer.isBuffer(arg.rawBody) && arg.rawBody.toString()).toBe(raw)
    expect(arg.headers.get('x-github-event')).toBe('ping')
    expect(res.headers.get('cache-control')).toBe('no-store')
  })

  test('חתימה לא תקינה: 401 מהשירות עובר כמו שהוא', async () => {
    h.service.receiveWebhook.mockResolvedValue({ status: 401, body: { error: 'bad_signature' } })
    const res = await webhookPOST(signedWebhook())
    expect(res.status).toBe(401)
  })

  test('rejects invalid signatures before runtime or database initialization', async () => {
    const res = await webhookPOST(new Request(`${URL_BASE}/api/ingest/webhook`, { method: 'POST', body: '{}' }))
    expect(res.status).toBe(401)
    expect(h.runtime).not.toHaveBeenCalled()
  })

  test('rejects oversized chunked bodies before runtime initialization', async () => {
    const res = await webhookPOST(signedWebhook('x'.repeat(2 * 1024 * 1024 + 1)))
    expect(res.status).toBe(413)
    expect(h.runtime).not.toHaveBeenCalled()
  })

  test('כשל בהרכבה (תצורה/מסד): 503 גנרי בלי לדלוף את ההודעה', async () => {
    h.runtime.mockRejectedValue(new Error('OTZ_INGEST_WEBHOOK_SECRET חסר'))
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await webhookPOST(signedWebhook())
    expect(res.status).toBe(503)
    expect(JSON.stringify(await res.json())).not.toContain('SECRET')
    spy.mockRestore()
  })
})

describe('קרון (מתג דלוק)', () => {
  beforeEach(() => { process.env.OTZ_INGEST_ROUTE_ENABLED = 'true'; process.env.CRON_SECRET = 'cron-secret-for-tests' })

  test('בלי סוד או עם סוד שגוי: 401 ולא מרכיב שירות', async () => {
    expect((await cronPOST(cronReq('tick'))).status).toBe(401)
    expect((await cronPOST(cronReq('tick', 'wrong-secret-of-same-len!'))).status).toBe(401)
    expect(h.runtime).not.toHaveBeenCalled()
  })

  test('משימה לא מוכרת: 400', async () => {
    const res = await cronPOST(cronReq('rm-rf', 'cron-secret-for-tests'))
    expect(res.status).toBe(400)
    expect(h.runtime).not.toHaveBeenCalled()
  })

  test('tick מריץ processInbox ואז drain; reconcile מקבל את ה-mode', async () => {
    h.service.processInbox.mockResolvedValue({ processed: 2 })
    h.service.drain.mockResolvedValue({ executedSteps: 0, stoppedBy: 'no_writer' })
    h.service.reconcile.mockResolvedValue({ ok: true })
    const tick = await cronPOST(cronReq(null, 'cron-secret-for-tests'))
    expect(tick.status).toBe(200)
    expect((await tick.json()).report).toEqual({ inbox: { processed: 2 }, drain: { executedSteps: 0, stoppedBy: 'no_writer' } })
    await cronPOST(cronReq('hourly', 'cron-secret-for-tests'))
    expect(h.service.reconcile).toHaveBeenCalledWith({ mode: 'hourly' })
  })

  test('כשל במשימה: 500 גנרי', async () => {
    h.service.processInbox.mockRejectedValue(new Error('boom: secret detail'))
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await cronPOST(cronReq('inbox', 'cron-secret-for-tests'))
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('secret detail')
    spy.mockRestore()
  })
})

describe('מסך הבקרה (מתג דלוק)', () => {
  beforeEach(() => { process.env.OTZ_INGEST_ROUTE_ENABLED = 'true' })
  const kill = (body) => new Request(`${URL_BASE}/api/ingest/control`, { method: 'POST', body: JSON.stringify(body) })

  test('בלי סשן 401, ללא הרשאת מנהל 403, ובשני המקרים לא מרכיב שירות', async () => {
    h.getServerSession.mockResolvedValueOnce(null)
    expect((await controlGET()).status).toBe(401)
    h.getServerSession.mockResolvedValueOnce({ user: { id: 'u1', roles: ['admin_books'] } })
    expect((await controlGET()).status).toBe(403)
    h.getServerSession.mockResolvedValueOnce({ user: { id: 'u1', roles: ['admin_books'] } })
    expect((await controlPOST(kill({ action: 'kill' }))).status).toBe(403)
    expect(h.runtime).not.toHaveBeenCalled()
    expect(h.service.setKill).not.toHaveBeenCalled()
  })

  test('מנהל: GET מחזיר health ו-POST kill/resume מעדכן את מתג הכיבוי', async () => {
    h.getServerSession.mockResolvedValue({ user: { id: 'a1', role: 'admin', roles: ['admin'] } })
    h.service.health.mockResolvedValue({ mode: 'dry-run', killed: false })
    const res = await controlGET()
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ mode: 'dry-run', killed: false, wiring: { hasGithub: true, canWrite: false } })
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect((await controlPOST(kill({ action: 'kill', reason: 'x'.repeat(500) }))).status).toBe(200)
    expect(h.service.setKill).toHaveBeenLastCalledWith(true, 'x'.repeat(200))
    await controlPOST(kill({ action: 'resume' }))
    expect(h.service.setKill).toHaveBeenLastCalledWith(false, null)
    expect((await controlPOST(kill({ action: 'delete-everything' }))).status).toBe(400)
  })
})
