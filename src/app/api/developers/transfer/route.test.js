// POST /api/developers/transfer: כבוי כברירת מחדל — 404 עם private/no-store, בלי session ובלי רשת; JSON פגום / גדול / CSRF נדחים לפני כל תלות.
import { afterEach, describe, expect, test, vi } from 'vitest'

const { getServerSession } = vi.hoisted(() => ({ getServerSession: vi.fn(async () => ({ user: { id: 'u1' } })) }))
vi.mock('next-auth', () => ({ getServerSession }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/db', () => ({ default: async () => {} }))
vi.mock('@/models/User', () => ({ default: { findById: () => ({ select: () => ({ lean: async () => ({ role: 'developer' }) }) }) } }))

const { actionRateLimit } = vi.hoisted(() => ({ actionRateLimit: vi.fn(async () => ({ ok: true })) }))
vi.mock('@/lib/devhubActions/serverDeps', () => ({ actionRateLimit, actionAudit: vi.fn(), actionTransferPilot: vi.fn() }))

import { POST } from './route'

const KEYS = ['DEVELOPER_HUB_ENABLED', 'DEVELOPER_HUB_TRANSFER_ENABLED']
const post = (body, headers = { origin: 'https://otzaria.org' }) => POST(new Request('https://otzaria.org/api/developers/transfer', { method: 'POST', headers, body }))

describe('POST /api/developers/transfer', () => {
  afterEach(() => { vi.restoreAllMocks(); for (const k of KEYS) delete process.env[k] })

  test.each([['הכול כבוי', {}], ['מתג ההעברה בלי המתג הראשי', { DEVELOPER_HUB_TRANSFER_ENABLED: '1' }], ['המתג הראשי בלי מתג ההעברה', { DEVELOPER_HUB_ENABLED: '1' }]])('%s — 404 עם no-store, בלי session ובלי רשת', async (_n, env) => {
    Object.assign(process.env, env)
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const res = await post(JSON.stringify({ op: 'transfer-preview' }))
    expect(res.status).toBe(404)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(getServerSession).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test('דלוק: JSON פגום, לא אובייקט וגדול מדי — שגיאה מובנית private לפני כל תלות', async () => {
    process.env.DEVELOPER_HUB_ENABLED = '1'
    process.env.DEVELOPER_HUB_TRANSFER_ENABLED = '1'
    for (const [body, status] of [['{', 400], ['null', 400], ['[]', 400], [JSON.stringify({ data: 'x'.repeat(33000) }), 413]]) {
      const res = await post(body)
      expect(res.status).toBe(status)
      expect(res.headers.get('cache-control')).toBe('private, no-store')
      expect((await res.json()).error).toBe('invalid_input')
    }
    expect(getServerSession).not.toHaveBeenCalled()
  })

  test('דלוק, בקשה מאתר אחר — 403 csrf_rejected', async () => {
    process.env.DEVELOPER_HUB_ENABLED = '1'
    process.env.DEVELOPER_HUB_TRANSFER_ENABLED = '1'
    const res = await post('{}', { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' })
    expect(res.status).toBe(403)
    expect((await res.json()).error).toBe('csrf_rejected')
  })

  test('דלוק, בלי טוקן GitHub בשרת: ה-handler מחזיר 503 not_configured (אחרי session ותפקיד), בלי רשת', async () => {
    process.env.DEVELOPER_HUB_ENABLED = '1'
    process.env.DEVELOPER_HUB_TRANSFER_ENABLED = '1'
    delete process.env.GITHUB_DEVHUB_TOKEN
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const res = await post(JSON.stringify({ op: 'transfer-preview', repo: 'otzaria', number: 1, targetRepo: 'otzaria-library' }))
    expect(res.status).toBe(503)
    expect((await res.json()).error).toBe('not_configured')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test('הגבלת קצב: ה-route מעביר את actionRateLimit; חריגה — 429 עם retry-after ו-no-store, בלי רשת', async () => {
    process.env.DEVELOPER_HUB_ENABLED = '1'
    process.env.DEVELOPER_HUB_TRANSFER_ENABLED = '1'
    actionRateLimit.mockResolvedValueOnce({ ok: false, retryAfter: 9 })
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const res = await post(JSON.stringify({ op: 'transfer-preview', repo: 'otzaria', number: 1, targetRepo: 'otzaria-library' }))
    expect(res.status).toBe(429)
    expect(res.headers.get('retry-after')).toBe('9')
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect((await res.json()).error).toBe('rate_limited')
    expect(actionRateLimit).toHaveBeenCalledWith('u1')
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
