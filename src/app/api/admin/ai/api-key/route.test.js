import { describe, it, expect, vi, beforeEach } from 'vitest'

// PUT /api/admin/ai/api-key — שער ההרשאה, מפתח מ-env, ובעיקר: המפתח לא חוזר בתשובה ולא נכנס ליומן.
const { gateMock, saveApiKeyMock, logMock, sourcesMock } = vi.hoisted(() => ({
  gateMock: vi.fn(),
  saveApiKeyMock: vi.fn(),
  logMock: vi.fn(),
  sourcesMock: vi.fn(),
}))

vi.mock('@/lib/ai/access', () => ({
  requireAiAdmin: gateMock,
  aiJson: (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } }),
  aiError: (status, error, extra = {}) => Response.json({ error, ...extra }, { status, headers: { 'cache-control': 'private, no-store' } }),
}))
vi.mock('@/lib/ai/settings', () => ({ getAiSettings: vi.fn(async () => ({ key: 'main' })), saveApiKey: saveApiKeyMock }))
vi.mock('@/lib/ai/audit', () => ({ logAiAction: logMock }))
vi.mock('@/lib/ai/adminStore', () => ({
  keySources: sourcesMock,
  adminSettingsView: () => ({ apiKey: { source: 'db', hint: '…aaaa' } }),
}))

import { PUT } from './route'

const API_KEY = `sk-ant-api03-${'a'.repeat(40)}`
const put = (body) => PUT({ json: async () => body })
const ADMIN = { id: '507f1f77bcf86cd799439011', name: 'מנהל' }

beforeEach(() => {
  gateMock.mockReset().mockResolvedValue({ ok: true, user: ADMIN })
  saveApiKeyMock.mockReset().mockResolvedValue(undefined)
  logMock.mockReset().mockResolvedValue(undefined)
  sourcesMock.mockReset().mockReturnValue({ api: null, admin: null })
})

describe('PUT /api/admin/ai/api-key', () => {
  it('בלי הרשאה — מחזיר את תשובת השער כמו שהיא (401/403)', async () => {
    gateMock.mockResolvedValue({ ok: false, response: Response.json({ error: 'x' }, { status: 403 }) })
    const res = await put({ field: 'api', value: API_KEY })
    expect(res.status).toBe(403)
    expect(saveApiKeyMock).not.toHaveBeenCalled()
  })

  it('שמירה: המפתח נשמר, התשובה והיומן בלי המפתח (רק רמז)', async () => {
    const res = await put({ field: 'api', value: API_KEY })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(saveApiKeyMock).toHaveBeenCalledWith({ field: 'api', value: API_KEY, userName: 'מנהל' })
    const text = await res.text()
    expect(text).not.toContain(API_KEY)
    expect(logMock).toHaveBeenCalledWith(ADMIN, 'settings.provider', { details: { field: 'api', cleared: false, hint: '…aaaa' } })
    expect(JSON.stringify(logMock.mock.calls)).not.toContain(API_KEY)
  })

  it('מפתח מ-env — 409 בלי שמירה', async () => {
    sourcesMock.mockReturnValue({ api: 'env', admin: null })
    const res = await put({ field: 'api', value: API_KEY })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/ANTHROPIC_API_KEY/)
    expect(saveApiKeyMock).not.toHaveBeenCalled()
  })

  it('מפתח לא תקין — 400, וההודעה לא מצטטת אותו', async () => {
    const res = await put({ field: 'admin', value: API_KEY })
    expect(res.status).toBe(400)
    expect(await res.text()).not.toContain(API_KEY)
    expect(saveApiKeyMock).not.toHaveBeenCalled()
  })

  it('מחיקה — נשמר ערך ריק, ביומן cleared בלי רמז', async () => {
    sourcesMock.mockReturnValue({ api: 'db', admin: null })
    const res = await put({ field: 'api', value: '' })
    expect(res.status).toBe(200)
    expect(saveApiKeyMock).toHaveBeenCalledWith({ field: 'api', value: '', userName: 'מנהל' })
    expect(logMock).toHaveBeenCalledWith(ADMIN, 'settings.provider', { details: { field: 'api', cleared: true, hint: null } })
  })

  it('כשל בהצפנה — 500 עם הסבר, בלי רישום ביומן', async () => {
    saveApiKeyMock.mockRejectedValue(new Error('חסר מפתח הצפנה'))
    const res = await put({ field: 'api', value: API_KEY })
    expect(res.status).toBe(500)
    expect(logMock).not.toHaveBeenCalled()
  })
})
