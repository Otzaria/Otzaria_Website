// מסך ההעברה והשכפול: כבוי כברירת מחדל (404), מפתח / מנהל כללי בלבד (התפקיד מה-DB), ודלוק — הטופס בלבד, בלי שום קריאה בטעינה.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

const state = vi.hoisted(() => ({ dbRole: 'developer', scopedApp: false }))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'u1', role: 'developer' } }) }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/db', () => ({ default: async () => {} }))
vi.mock('@/models/User', () => ({ default: { findById: () => ({ select: () => ({ lean: async () => (state.dbRole ? { _id: 'u1', role: state.dbRole } : null) }) }) } }))
vi.mock('@/lib/devhub/actionCredentials', async (importOriginal) => {
  const real = await importOriginal()
  return { ...real, resolveDevhubActionEnv: async () => state.scopedApp
    ? real.resolveDevhubActionEnv({ ...process.env, GITHUB_DEVHUB_USE_BOT_WRITE: '1' }, {
      getRead: () => ({ org: 'Otzaria', token: async () => 'test-reader' }),
      getWriter: () => async () => 'test-writer',
    }) : real.resolveDevhubActionEnv() }
})
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND') } }))

import DevelopersTransferPage from './page'

const KEYS = ['DEVELOPER_HUB_ENABLED', 'DEVELOPER_HUB_TRANSFER_ENABLED', 'DEVELOPER_HUB_TRANSFER_CLONE', 'DEVELOPER_HUB_TRANSFER_SPLIT', 'DEVELOPER_HUB_TRANSFER_DRY_RUN', 'DEVELOPER_HUB_ACTIONS_ENABLED']

describe('DevelopersTransferPage', () => {
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]))
  let fetchSpy
  beforeEach(() => {
    for (const k of KEYS) delete process.env[k]
    state.dbRole = 'developer'
    state.scopedApp = false
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ status: 200, json: async () => ({ ok: true }) })
  })
  afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] } vi.restoreAllMocks() })
  const on = () => { process.env.DEVELOPER_HUB_ENABLED = '1'; process.env.DEVELOPER_HUB_TRANSFER_ENABLED = '1' }

  test.each([
    ['הכול כבוי', {}],
    ['מתג ההעברה בלבד', { DEVELOPER_HUB_TRANSFER_ENABLED: '1' }],
    ['המתג הראשי בלי מתג ההעברה', { DEVELOPER_HUB_ENABLED: '1' }],
  ])('%s — 404', async (_name, env) => {
    Object.assign(process.env, env)
    await expect(DevelopersTransferPage()).rejects.toThrow('NEXT_NOT_FOUND')
  })

  test('דלוק אבל תפקיד רגיל ב-DB — "אין הרשאה", בלי הטופס', async () => {
    on()
    state.dbRole = 'user'
    render(await DevelopersTransferPage())
    expect(screen.getByText('אין לך הרשאה למסך הזה')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'תצוגה מקדימה' })).toBeNull()
  })

  test('מפתח: הטופס מוצג במצב תוכנית בלבד, בלי כלי שכפול כשהוא כבוי, ובלי שום קריאה בטעינה', async () => {
    on()
    render(await DevelopersTransferPage())
    expect(screen.getByRole('heading', { name: 'העברה, שכפול ואימות' })).toBeInTheDocument()
    expect(screen.getByText(/dry-run/)).toBeInTheDocument()
    expect(screen.getByLabelText('מאגר המקור')).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: 'שכפול' })).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test('מתג השכפול דלוק: מופיע בורר כלי', async () => {
    on()
    process.env.DEVELOPER_HUB_TRANSFER_CLONE = '1'
    render(await DevelopersTransferPage())
    expect(screen.getByRole('radio', { name: 'שכפול' })).toBeInTheDocument()
  })

  test('מתג הפיצול דלוק: כלי הפיצול מופיע', async () => {
    on()
    process.env.DEVELOPER_HUB_TRANSFER_SPLIT = '1'
    render(await DevelopersTransferPage())
    expect(screen.getByRole('radio', { name: 'פיצול' })).toBeInTheDocument()
  })
  test('scoped App credentials enable the live transfer notice when configured', async () => {
    on()
    process.env.DEVELOPER_HUB_TRANSFER_DRY_RUN = '0'
    state.scopedApp = true
    render(await DevelopersTransferPage())
    expect(screen.getByText(/הכתיבה כפופה להרשאות/)).toBeInTheDocument()
    expect(screen.queryByText(/dry-run/)).toBeNull()
  })
})
