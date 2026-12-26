// מסך כללי ההקצאה: כבוי כברירת מחדל (404), מפתח / מנהל כללי בלבד (התפקיד מה-DB), ודלוק — מסך הכללים עצמו (בלי כתיבה בטעינה).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

const state = vi.hoisted(() => ({ dbRole: 'developer' }))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'u1', role: 'developer' } }) }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/db', () => ({ default: async () => {} }))
vi.mock('@/models/User', () => ({ default: { findById: () => ({ select: () => ({ lean: async () => (state.dbRole ? { _id: 'u1', role: state.dbRole } : null) }) }) } }))
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND') } }))

import DevelopersRulesPage from './page'

const KEYS = ['DEVELOPER_HUB_ENABLED', 'DEVELOPER_HUB_AUTOMATION_ENABLED', 'DEVELOPER_HUB_AUTOMATION_RULES']

describe('DevelopersRulesPage', () => {
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]))
  let fetchSpy
  beforeEach(() => {
    for (const k of KEYS) delete process.env[k]
    state.dbRole = 'developer'
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ status: 200, json: async () => ({ ok: true, rules: [], queues: {}, canCreateGlobal: false, globalDryRun: true, entries: [] }) })
  })
  afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] } vi.restoreAllMocks() })
  const on = () => { process.env.DEVELOPER_HUB_ENABLED = '1'; process.env.DEVELOPER_HUB_AUTOMATION_ENABLED = '1'; process.env.DEVELOPER_HUB_AUTOMATION_RULES = '1' }

  test.each([
    ['הכול כבוי', {}],
    ['מתג הכללים בלבד', { DEVELOPER_HUB_AUTOMATION_RULES: '1' }],
    ['מתג האוטומציה בלי מתג הכללים', { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_AUTOMATION_ENABLED: '1' }],
  ])('%s — 404', async (_name, env) => {
    Object.assign(process.env, env)
    await expect(DevelopersRulesPage()).rejects.toThrow('NEXT_NOT_FOUND')
  })

  test('דלוק אבל תפקיד רגיל ב-DB — "אין הרשאה", בלי מסך כללים', async () => {
    on()
    state.dbRole = 'user'
    render(await DevelopersRulesPage())
    expect(screen.getByText('אין לך הרשאה למסך הזה')).toBeInTheDocument()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test('מפתח: מסך הכללים נטען דרך POST list ויומן בלבד (שום כתיבה בטעינה), במצב ריק ברור', async () => {
    on()
    render(await DevelopersRulesPage())
    expect(await screen.findByText('אין כללים')).toBeInTheDocument()
    const ops = fetchSpy.mock.calls.map(([, init]) => JSON.parse(init.body).op).sort()
    expect(ops).toEqual(['audit', 'list'])
    expect(screen.getByText('טרם הוגדרו תורי ניתוב באתר', { exact: false })).toBeInTheDocument()
  })
})
