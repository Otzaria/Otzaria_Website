// POST /api/developers/actions: כבוי כברירת מחדל — 404, private/no-store, בלי session ובלי פנייה ל-GitHub.
import { afterEach, describe, expect, test, vi } from 'vitest'

const { getServerSession } = vi.hoisted(() => ({ getServerSession: vi.fn(async () => ({ user: { id: 'u1' } })) }))
vi.mock('next-auth', () => ({ getServerSession }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/db', () => ({ default: async () => {} }))
vi.mock('@/models/User', () => ({ default: { findById: () => ({ select: () => ({ lean: async () => ({ role: 'developer' }) }) }) } }))

import { POST } from './route'

describe('POST /api/developers/actions', () => {
  afterEach(() => { vi.restoreAllMocks(); delete process.env.DEVELOPER_HUB_ACTIONS_ENABLED; delete process.env.DEVELOPER_HUB_ENABLED })

  test('כל המתגים כבויים — 404 עם no-store, בלי session ובלי רשת', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const res = await POST(new Request('https://otzaria.org/api/developers/actions', {
      method: 'POST', headers: { origin: 'https://otzaria.org', 'content-type': 'application/json' }, body: JSON.stringify({ action: 'set-area' }),
    }))
    expect(res.status).toBe(404)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(getServerSession).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test('invalid and oversized JSON return private structured errors before accessing dependencies', async () => {
    process.env.DEVELOPER_HUB_ENABLED = '1'
    process.env.DEVELOPER_HUB_ACTIONS_ENABLED = '1'
    for (const [body, status] of [['{', 400], ['null', 400], ['[]', 400], [JSON.stringify({ data: 'x'.repeat(17000) }), 413]]) {
      const response = await POST(new Request('https://otzaria.org/api/developers/actions', { method: 'POST', headers: { origin: 'https://otzaria.org' }, body }))
      expect(response.status).toBe(status)
      expect(response.headers.get('cache-control')).toBe('private, no-store')
      expect((await response.json()).error).toBe('invalid_input')
    }
  })

  test('מתג ראשי דלוק, בקשה מאתר אחר — 403 csrf_rejected', async () => {
    process.env.DEVELOPER_HUB_ENABLED = '1'
    process.env.DEVELOPER_HUB_ACTIONS_ENABLED = '1'
    const res = await POST(new Request('https://otzaria.org/api/developers/actions', {
      method: 'POST', headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }, body: '{}',
    }))
    expect(res.status).toBe(403)
    expect((await res.json()).error).toBe('csrf_rejected')
  })
})
