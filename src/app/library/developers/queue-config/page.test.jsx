// מסך תורי האחריות: כבוי כברירת מחדל (404), מפתח / מנהל כללי בלבד, וקריאה בלבד (בלי רשת בטעינה).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

const state = vi.hoisted(() => ({ dbRole: 'developer' }))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'u1', role: 'developer' } }) }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/db', () => ({ default: async () => {} }))
vi.mock('@/models/User', () => ({ default: { findById: () => ({ select: () => ({ lean: async () => (state.dbRole ? { _id: 'u1', role: state.dbRole } : null) }) }) } }))
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND') } }))

import DevelopersQueueConfigPage from './page'

const KEYS = ['DEVELOPER_HUB_ENABLED', 'DEVELOPER_HUB_AUTOMATION_ENABLED', 'DEVELOPER_HUB_AUTOMATION_RULES']

describe('DevelopersQueueConfigPage', () => {
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]))
  let fetchSpy
  beforeEach(() => {
    for (const k of KEYS) delete process.env[k]
    state.dbRole = 'developer'
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('אסור רשת בטעינה'))
  })
  afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] } vi.restoreAllMocks() })
  const on = () => { process.env.DEVELOPER_HUB_ENABLED = '1'; process.env.DEVELOPER_HUB_AUTOMATION_ENABLED = '1'; process.env.DEVELOPER_HUB_AUTOMATION_RULES = '1' }

  test.each([
    ['הכול כבוי', {}],
    ['מתג הכללים בלבד', { DEVELOPER_HUB_AUTOMATION_RULES: '1' }],
    ['מתג האוטומציה בלי מתג הכללים', { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_AUTOMATION_ENABLED: '1' }],
  ])('%s — 404', async (_name, env) => {
    Object.assign(process.env, env)
    await expect(DevelopersQueueConfigPage()).rejects.toThrow('NEXT_NOT_FOUND')
  })

  test('דלוק אבל תפקיד רגיל ב-DB — "אין הרשאה", בלי המסך', async () => {
    on()
    state.dbRole = 'user'
    render(await DevelopersQueueConfigPage())
    expect(screen.getByText('אין לך הרשאה למסך הזה')).toBeInTheDocument()
    expect(screen.queryByText('תורי אחריות לניתוב')).not.toBeInTheDocument()
  })

  test('מפתח: המסך מוצג עם הסבר ומצב ריק ברור (הקובץ הוא {}), בלי קריאות רשת', async () => {
    on()
    render(await DevelopersQueueConfigPage())
    expect(screen.getByRole('heading', { name: 'תורי אחריות לניתוב' })).toBeInTheDocument()
    expect(screen.getByText('לא הוגדרו תורים')).toBeInTheDocument()
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
