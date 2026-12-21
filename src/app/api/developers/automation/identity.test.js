// POST /api/developers/automation: הזהות נקבעת לפי ה-id המספרי היציב של חשבון ה-GitHub המקושר, והשם נלקח טרי מ-GitHub
// (GET /user/{id}) — לא מה-login ששמור באתר (שיכול להתיישן אחרי שינוי שם, ולהיתפס בידי אחר). GitHub מדומה, בלי רשת.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'u1' } })) }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/db', () => ({ default: async () => ({ connection: { collection: () => ({}) } }) }))
vi.mock('@/models/User', () => ({
  default: { findById: () => ({ select: () => ({ lean: async () => ({ role: 'developer', githubId: 4242, githubLogin: 'old-name' }) }) }) },
}))

import { POST } from './route'

const ENVS = { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_AUTOMATION_ENABLED: '1', DEVELOPER_HUB_AUTOMATION_TAKE: '1', GITHUB_DEVHUB_TOKEN: 'read-token-for-test' }

describe('POST /api/developers/automation — זהות לפי id', () => {
  let urls
  beforeEach(() => {
    urls = []
    Object.assign(process.env, ENVS)
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      urls.push(String(url))
      const body = String(url).endsWith('/user/4242') ? { id: 4242, login: 'new-name' } : {}
      return new Response(JSON.stringify(body), { status: String(url).endsWith('/user/4242') ? 200 : 404 })
    }))
  })
  afterEach(() => { vi.unstubAllGlobals(); for (const k of Object.keys(ENVS)) delete process.env[k] })

  test('ה-login נגזר מה-id מול GitHub, ושום בקשה לא משתמשת בשם השמור והמיושן', async () => {
    await POST(new Request('https://otzaria.org/api/developers/automation', { method: 'POST', headers: { origin: 'https://otzaria.org' }, body: JSON.stringify({ op: 'take', repo: 'otzaria', number: 5, dryRun: true }) }))
    expect(urls.some((u) => u.endsWith('/user/4242'))).toBe(true)
    expect(urls.filter((u) => u.includes('old-name'))).toEqual([])
  })
})
