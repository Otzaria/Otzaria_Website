import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { resolveModels, EFFORT_LEVELS } from '@/lib/ai/models'
import { LIMITS } from '@/lib/ai/adminSettings'

const api = vi.hoisted(() => ({
  loadSettings: vi.fn(),
  saveSettings: vi.fn(),
  loadStats: vi.fn(),
  loadUsers: vi.fn(),
  loadAudit: vi.fn(),
  loadRepos: vi.fn(),
  loadPlatformCost: vi.fn(),
  saveApiKey: vi.fn(),
  testConnection: vi.fn(),
  saveUserLimit: vi.fn(),
}))
vi.mock('./aiAdminApi', () => api)

import AiAdminScreen from './AiAdminScreen'

const SETTINGS = {
  apiKey: { source: 'db', hint: '…1234', updatedAt: null, updatedByName: null, decryptable: true },
  adminApiKey: { configured: false, source: null, hint: null, decryptable: null },
  encryptionKeyConfigured: true,
  lastConnectionCheck: null,
  defaultModel: 'claude-opus-5-5',
  models: resolveModels(undefined),
  webTools: true, githubTools: true, defaultSessionLimitUsd: 2, defaultWeeklyLimitUsd: 10, monthlyBudgetUsd: 100,
  privateRepoAllowlist: [], extraInstructions: '', githubConfigured: true, effortLevels: EFFORT_LEVELS, caps: LIMITS,
  updatedAt: '2026-12-22T10:00:00.000Z',
}
const STATS = {
  period: '30d', granularity: 'day', from: '2026-11-22T10:00:00.000Z',
  totals: { costUsd: 1.25, conversations: 3, messages: 9, activeUsers: 2, calls: 12, inputTokens: 1000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 0 },
  byUser: [], byModel: [], series: [{ date: '2026-12-22', costUsd: 1.25, calls: 12 }],
  month: { spentUsd: 5, budgetUsd: 100, exceeded: false, start: '2026-12-01T00:00:00.000Z' },
}

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset()
  api.loadSettings.mockResolvedValue({ settings: SETTINGS })
  api.loadStats.mockResolvedValue(STATS)
  api.loadUsers.mockResolvedValue({ users: [], defaults: { sessionLimitUsd: 2, weeklyLimitUsd: 10 } })
  api.loadAudit.mockResolvedValue({ entries: [], total: 0, page: 1, pageSize: 50, pageCount: 1, actions: [] })
})

describe('AiAdminScreen', () => {
  it('כותרת, שבע לשוניות, והסקירה נטענת כברירת מחדל', async () => {
    render(<AiAdminScreen />)
    expect(screen.getByRole('heading', { level: 1, name: 'ניהול AI' })).toBeInTheDocument()
    expect(screen.getAllByRole('tab')).toHaveLength(7)
    expect(screen.getByRole('tab', { name: 'סקירה' })).toHaveAttribute('aria-selected', 'true')
    expect((await screen.findAllByText('$1.25', { selector: 'bdi' })).length).toBeGreaterThan(0)
    expect(api.loadStats).toHaveBeenCalledWith('30d')
    // לשוניות שלא נפתחו — לא נטענו
    expect(api.loadUsers).not.toHaveBeenCalled()
    expect(api.loadAudit).not.toHaveBeenCalled()
  })

  it('מעבר ללשונית נטען בפעם הראשונה, והלוח הקודם נשאר מוסתר', async () => {
    const user = userEvent.setup()
    render(<AiAdminScreen />)
    await screen.findAllByText('$1.25', { selector: 'bdi' })
    await user.click(screen.getByRole('tab', { name: 'משתמשים ומכסות' }))
    expect(await screen.findByText('אין משתמשים עם גישה ל-AI')).toBeInTheDocument()
    expect(api.loadUsers).toHaveBeenCalledTimes(1)
    expect(document.getElementById('ai-admin-panel-overview')).toHaveAttribute('hidden')
    await user.click(screen.getByRole('tab', { name: 'סקירה' }))
    await user.click(screen.getByRole('tab', { name: 'משתמשים ומכסות' }))
    expect(api.loadUsers).toHaveBeenCalledTimes(1)
  })

  it('?tab= פותח ישר את הלשונית; ההגדרות משותפות ללשוניות', async () => {
    render(<AiAdminScreen initialTab="provider" />)
    expect(screen.getByRole('tab', { name: 'ספק API' })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByText('…1234')).toBeInTheDocument()
    expect(screen.getByText('איך החיוב עובד')).toBeInTheDocument()
    expect(api.loadSettings).toHaveBeenCalledTimes(1)
  })

  it('כשל בטעינת ההגדרות — הודעה ו"נסה שוב"', async () => {
    api.loadSettings.mockRejectedValueOnce(Object.assign(new Error('לא הצלחנו לטעון את ההגדרות.'), { status: 500 }))
    const user = userEvent.setup()
    render(<AiAdminScreen initialTab="general" />)
    expect(await screen.findByText('לא הצלחנו לטעון את ההגדרות.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /נסה שוב/ }))
    await waitFor(() => expect(screen.getByRole('switch', { name: 'כלי GitHub' })).toBeInTheDocument())
  })
})
