// @vitest-environment node
// רשימת הדיווחים: mineCount הוא של המשתמש המחובר בלבד, בכל לשונית ובכל סינון, והתשובה לא נשמרת במטמון.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/db', () => ({ default: vi.fn().mockResolvedValue(undefined) }))
vi.mock('next-auth', () => ({ getServerSession: vi.fn() }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/corrections/runtime.js', () => ({ loadCorrectionsConfig: vi.fn().mockResolvedValue({}) }))

import { getServerSession } from 'next-auth'
import ErrorReport from '@/models/ErrorReport'
import User from '@/models/User'
import { GET } from './route'

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa'
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb'
const claimed = (assignee, state = 'open') => ({ state, 'manual.status': 'claimed', 'manual.assignee': assignee })
const ROWS = [claimed(A), claimed(A), claimed(B), claimed(A, 'closed_manual'), { state: 'open', 'manual.status': 'queued' }]

const chain = { select: () => chain, sort: () => chain, skip: () => chain, limit: () => chain, lean: async () => [] }
const get = async (userId, query) => {
  vi.mocked(getServerSession).mockResolvedValue({ user: { id: userId } })
  return GET(new Request(`http://x/api/corrections/reports?${query}`))
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(User, 'findById').mockImplementation((_id) => ({ select: () => ({ lean: async () => ({ _id, role: 'user', isCorrectionsVolunteer: _id !== 'plain' }) }) }))
  vi.spyOn(ErrorReport, 'find').mockReturnValue(chain)
  vi.spyOn(ErrorReport, 'countDocuments').mockImplementation(async (filter) => ROWS.filter((row) => Object.entries(filter).every(([k, v]) => row[k] === v)).length)
})

describe('GET /api/corrections/reports — mineCount', () => {
  it.each(['view=queued', 'view=mine', 'view=closed', 'view=queued&book=x'])('%s: מה שפתוח ומשויך למשתמש המחובר בלבד', async (query) => {
    expect((await (await get(A, `${query}&sort=newest`)).json()).mineCount).toBe(2)
    const res = await get(B, `${query}&sort=newest`)
    expect((await res.json()).mineCount).toBe(1)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
  })

  it('בלי הרשאה — 403 בלי מונה', async () => {
    const res = await get('plain', 'view=queued')
    expect(res.status).toBe(403)
    expect(await res.json()).not.toHaveProperty('mineCount')
  })
})
