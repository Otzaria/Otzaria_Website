// POST /api/developers/automation: כבוי כברירת מחדל — 404 עם no-store, בלי session ובלי רשת; CSRF; JSON פגום.
import { afterEach, describe, expect, test, vi } from 'vitest'

const { getServerSession } = vi.hoisted(() => ({ getServerSession: vi.fn(async () => ({ user: { id: 'u1' } })) }))
vi.mock('next-auth', () => ({ getServerSession }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/db', () => ({ default: async () => ({ connection: { collection: () => ({}) } }) }))
vi.mock('@/models/User', () => ({ default: { findById: () => ({ select: () => ({ lean: async () => ({ role: 'developer' }) }) }) } }))

import { POST } from './route'

const url = 'https://otzaria.org/api/developers/automation'
const ENVS = ['DEVELOPER_HUB_ENABLED', 'DEVELOPER_HUB_AUTOMATION_ENABLED', 'DEVELOPER_HUB_AUTOMATION_TAKE']

describe('POST /api/developers/automation', () => {
  afterEach(() => { vi.restoreAllMocks(); getServerSession.mockClear(); for (const k of ENVS) delete process.env[k] })

  test('כל המתגים כבויים — 404 עם no-store, בלי session ובלי רשת', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const res = await POST(new Request(url, { method: 'POST', headers: { origin: 'https://otzaria.org' }, body: JSON.stringify({ op: 'take' }) }))
    expect(res.status).toBe(404)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(getServerSession).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test('מתג ראשי בלי מתג TAKE — עדיין 404', async () => {
    process.env.DEVELOPER_HUB_ENABLED = '1'
    process.env.DEVELOPER_HUB_AUTOMATION_ENABLED = '1'
    expect((await POST(new Request(url, { method: 'POST', headers: { origin: 'https://otzaria.org' }, body: '{}' }))).status).toBe(404)
  })

  test('מתגים דלוקים: בקשה מאתר אחר — 403; JSON פגום / לא אובייקט / גדול — 400 / 413 לפני כל תלות', async () => {
    for (const k of ENVS) process.env[k] = '1'
    const cross = await POST(new Request(url, { method: 'POST', headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }, body: '{}' }))
    expect(cross.status).toBe(403)
    expect((await cross.json()).error).toBe('csrf_rejected')
    for (const [body, status] of [['{', 400], ['null', 400], ['[]', 400], [JSON.stringify({ data: 'x'.repeat(9000) }), 413]]) {
      const res = await POST(new Request(url, { method: 'POST', headers: { origin: 'https://otzaria.org' }, body }))
      expect(res.status).toBe(status)
      expect(res.headers.get('cache-control')).toBe('private, no-store')
    }
    expect(getServerSession).not.toHaveBeenCalled()
  })
})
