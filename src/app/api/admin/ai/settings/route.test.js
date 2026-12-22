import { describe, it, expect, vi, beforeEach } from 'vitest'

// PUT /api/admin/ai/settings — בדיקה, עדכון מותנה (409), אימות מאגרים מול GitHub ויומן לפי תחום.
// adminSettings.js אמיתי (הבדיקה עצמה); ה-DB וה-GitHub מדומים.
const { gateMock, applyMock, logMock, reposMock, ghConfiguredMock, settingsDoc } = vi.hoisted(() => ({
  gateMock: vi.fn(),
  applyMock: vi.fn(),
  logMock: vi.fn(),
  reposMock: vi.fn(),
  ghConfiguredMock: vi.fn(),
  settingsDoc: { current: {} },
}))

vi.mock('@/lib/ai/access', () => ({
  requireAiAdmin: gateMock,
  aiJson: (body, status = 200) => Response.json(body, { status }),
  aiError: (status, error, extra = {}) => Response.json({ error, ...extra }, { status }),
}))
vi.mock('@/lib/ai/settings', () => ({ getAiSettings: vi.fn(async () => settingsDoc.current) }))
vi.mock('@/lib/ai/githubApi', () => ({ listOrgRepos: reposMock, githubConfigured: ghConfiguredMock }))
vi.mock('@/lib/ai/audit', () => ({ logAiAction: logMock }))
vi.mock('@/lib/ai/adminStore', () => ({
  applySettingsUpdate: applyMock,
  adminSettingsView: (s) => ({ view: true, privateRepoAllowlist: s?.privateRepoAllowlist || [] }),
}))

import { PUT, GET } from './route'

const ADMIN = { id: '507f1f77bcf86cd799439011', name: 'מנהל' }
const put = (body) => PUT({ json: async () => body })

beforeEach(() => {
  gateMock.mockReset().mockResolvedValue({ ok: true, user: ADMIN })
  applyMock.mockReset().mockImplementation(async (update) => ({ conflict: false, settings: { ...settingsDoc.current, ...update } }))
  logMock.mockReset().mockResolvedValue(undefined)
  reposMock.mockReset().mockResolvedValue([{ name: 'Secret', private: true }, { name: 'open', private: false }])
  ghConfiguredMock.mockReset().mockReturnValue(true)
  settingsDoc.current = { webTools: true, monthlyBudgetUsd: 100, privateRepoAllowlist: ['old'] }
})

describe('/api/admin/ai/settings', () => {
  it('GET בלי הרשאה — תשובת השער', async () => {
    gateMock.mockResolvedValue({ ok: false, response: Response.json({ error: 'x' }, { status: 401 }) })
    expect((await GET()).status).toBe(401)
  })

  it('שדה לא מוכר — 400 בלי כתיבה', async () => {
    const res = await put({ apiKeyEncrypted: 'x' })
    expect(res.status).toBe(400)
    expect(applyMock).not.toHaveBeenCalled()
  })

  it('שינוי כללי — נכתב ונרשם ביומן settings.general בלבד', async () => {
    const res = await put({ webTools: false, monthlyBudgetUsd: 250, expectedUpdatedAt: '2026-12-22T10:00:00.000Z' })
    expect(res.status).toBe(200)
    expect(applyMock).toHaveBeenCalledWith({ webTools: false, monthlyBudgetUsd: 250 }, new Date('2026-12-22T10:00:00.000Z'))
    expect(logMock).toHaveBeenCalledTimes(1)
    expect(logMock.mock.calls[0][1]).toBe('settings.general')
  })

  it('מנהל אחר שמר בינתיים — 409 בלי רישום ביומן', async () => {
    applyMock.mockResolvedValue({ conflict: true })
    const res = await put({ webTools: false, expectedUpdatedAt: '2026-12-22T10:00:00.000Z' })
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('conflict')
    expect(logMock).not.toHaveBeenCalled()
  })

  it('מאגר פרטי חדש — מאומת מול GitHub ונשמר בשם הקנוני; settings.repos ביומן', async () => {
    const res = await put({ privateRepoAllowlist: ['old', 'secret'] })
    expect(res.status).toBe(200)
    expect(applyMock.mock.calls[0][0]).toEqual({ privateRepoAllowlist: ['old', 'Secret'] })
    expect(logMock).toHaveBeenCalledWith(ADMIN, 'settings.repos', { details: { added: ['Secret'], removed: [] } })
  })

  it('מאגר ציבורי ברשימת ההיתר — 400', async () => {
    const res = await put({ privateRepoAllowlist: ['open'] })
    expect(res.status).toBe(400)
    expect(applyMock).not.toHaveBeenCalled()
  })

  it('הסרה בלבד — בלי פנייה ל-GitHub (עובד גם כשאין חיבור)', async () => {
    ghConfiguredMock.mockReturnValue(false)
    const res = await put({ privateRepoAllowlist: [] })
    expect(res.status).toBe(200)
    expect(reposMock).not.toHaveBeenCalled()
    expect(logMock).toHaveBeenCalledWith(ADMIN, 'settings.repos', { details: { added: [], removed: ['old'] } })
  })

  it('GitHub נופל באישור מאגר חדש — 502', async () => {
    reposMock.mockRejectedValue(new Error('boom'))
    const res = await put({ privateRepoAllowlist: ['old', 'secret'] })
    expect(res.status).toBe(502)
  })
})
