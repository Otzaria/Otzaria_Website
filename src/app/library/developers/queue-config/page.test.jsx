// מסך תורי האחריות: כבוי כברירת מחדל (404), מפתח / מנהל כללי בלבד, וקריאה בלבד (בלי רשת בטעינה).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

const state = vi.hoisted(() => ({ dbRole: 'developer', session: { user: { id: 'u1', role: 'developer' } } }))
vi.mock('next-auth', () => ({ getServerSession: async () => state.session }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/db', () => ({ default: async () => {} }))
vi.mock('@/models/User', () => ({ default: { findById: () => ({ select: () => ({ lean: async () => (state.dbRole ? { _id: 'u1', role: state.dbRole } : null) }) }) } }))
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND') } }))

vi.mock('@/lib/devhub/automation/serverStore', () => ({ getAutomationStore: () => ({ get: async () => null }) }))

import DevelopersQueueConfigPage from './page'

const KEYS = ['DEVELOPER_HUB_ENABLED', 'DEVELOPER_HUB_AUTOMATION_ENABLED', 'DEVELOPER_HUB_AUTOMATION_RULES']

describe('DevelopersQueueConfigPage', () => {
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]))
  let fetchSpy
  beforeEach(() => {
    for (const k of KEYS) delete process.env[k]
    state.dbRole = 'developer'
    state.session = { user: { id: 'u1', role: 'developer' } }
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

  test('מפתח: המסך מציג תורי ברירת מחדל בלי קריאות רשת', async () => {
    on()
    render(await DevelopersQueueConfigPage())
    expect(screen.getByRole('heading', { name: 'תורי אחריות לניתוב' })).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'תורים נוכחיים' })).toBeInTheDocument()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  // הרשאה נקבעת לפי התפקיד ב-DB (לא ה-JWT): רק מפתח ומנהל כללי. תפקידי ניהול מוגבלים-תחום ומשתמש רגיל — לא.
  test.each([
    ['מנהל תוספים', 'admin_plugins'],
    ['מנהל ספרים', 'admin_books'],
    ['מנהל ספרים בלבד', 'admin_books_only'],
    ['מנהל OCR', 'admin_ocr'],
    ['משתמש רגיל', 'user'],
  ])('%s — אין הרשאה למסך', async (_name, role) => {
    on()
    state.dbRole = role
    render(await DevelopersQueueConfigPage())
    expect(screen.getByText('אין לך הרשאה למסך הזה')).toBeInTheDocument()
    expect(screen.queryByText('תורי אחריות לניתוב')).not.toBeInTheDocument()
  })

  test.each([
    ['ללא session', null, 'developer'],
    ['session בלי מזהה משתמש', { user: {} }, 'developer'],
    ['משתמש שנמחק מה-DB (ה-JWT עדיין טוען תפקיד מפתח)', { user: { id: 'u1', role: 'developer' } }, null],
  ])('%s — אין הרשאה, גם כשהמתגים דלוקים', async (_name, session, dbRole) => {
    on()
    state.session = session
    state.dbRole = dbRole
    render(await DevelopersQueueConfigPage())
    expect(screen.getByText('אין לך הרשאה למסך הזה')).toBeInTheDocument()
  })

  test('מנהל כללי רואה את המסך', async () => {
    on()
    state.dbRole = 'admin'
    render(await DevelopersQueueConfigPage())
    expect(screen.getByRole('heading', { name: 'תורי אחריות לניתוב' })).toBeInTheDocument()
  })

  test('הסרת תפקיד מפתח ב-DB חלה מיד, גם אם ה-JWT עדיין טוען אחרת', async () => {
    on()
    state.session = { user: { id: 'u1', role: 'developer' } }
    state.dbRole = 'user'
    render(await DevelopersQueueConfigPage())
    expect(screen.getByText('אין לך הרשאה למסך הזה')).toBeInTheDocument()
  })
})
