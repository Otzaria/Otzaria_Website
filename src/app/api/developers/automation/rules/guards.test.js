// POST /api/developers/automation/rules: פעולת הכתיבה שעוברת דרך חבילת הפעולות (#330) חייבת לקבל את אותן הגנות כמו
// POST /api/developers/actions — הגבלת קצב למשתמש, יומן פעולות וראיית פיילוט להעברה. בלי הגנות אלה אפשר לעקוף את
// תקרת הבקשות דרך מסלול ה-rules.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const captured = vi.hoisted(() => ({ deps: null, result: { status: 200, body: { ok: true } }, invalidate: vi.fn() }))

vi.mock('@/lib/devhub/github', async (importOriginal) => ({ ...await importOriginal(), invalidateDevhubCache: captured.invalidate }))

vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'u1' } })) }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/db', () => ({ default: async () => ({ connection: { collection: () => ({}) } }) }))
vi.mock('@/models/User', () => ({ default: { findById: () => ({ select: () => ({ lean: async () => ({ role: 'developer' }) }) }) } }))
vi.mock('@/lib/devhub/automation/rulesApi', () => ({
  handleRulesRequest: async (_req, deps) => { await deps.runAction({ op: 'noop' }); return { status: 200, body: { ok: true } } },
  resolveAssigneeInfo: async () => ({}),
}))
vi.mock('@/lib/devhubActions/handler', () => ({
  handleDevhubAction: async (_req, deps) => { captured.deps = deps; return captured.result },
}))

import { POST } from './route'

const ENVS = { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_AUTOMATION_ENABLED: '1', DEVELOPER_HUB_AUTOMATION_RULES: '1', GITHUB_DEVHUB_TOKEN: 'read-token-for-test' }

describe('POST /api/developers/automation/rules — הגנות פעולת הכתיבה', () => {
  beforeEach(() => { captured.deps = null; captured.invalidate.mockClear(); captured.result = { status: 200, body: { ok: true } }; Object.assign(process.env, ENVS) })
  afterEach(() => { for (const k of Object.keys(ENVS)) delete process.env[k] })

  test('handleDevhubAction מקבל הגבלת קצב, יומן וראיית פיילוט', async () => {
    const res = await POST(new Request('https://otzaria.org/api/developers/automation/rules', { method: 'POST', headers: { origin: 'https://otzaria.org' }, body: JSON.stringify({ op: 'list' }) }))
    expect(res.status).toBe(200)
    expect(typeof captured.deps.rateLimit).toBe('function')
    expect(typeof captured.deps.audit?.write).toBe('function')
    expect(typeof captured.deps.transferPilot?.load).toBe('function')
  })
})

test.each([
  [{ ok: true, result: 'done' }, true],
  [{ ok: false, uncertain: true }, true],
  [{ ok: true, result: 'dry-run' }, false],
  [{ ok: true, result: 'noop' }, false],
])('cache invalidation after action %j', async (body, invalidate) => {
  Object.assign(process.env, ENVS)
  captured.invalidate.mockClear()
  captured.result = { status: 200, body }
  try {
    await POST(new Request('https://otzaria.org/api/developers/automation/rules', { method: 'POST', headers: { origin: 'https://otzaria.org' }, body: JSON.stringify({ op: 'take' }) }))
    expect(captured.invalidate).toHaveBeenCalledTimes(invalidate ? 1 : 0)
  } finally { for (const k of Object.keys(ENVS)) delete process.env[k] }
})
