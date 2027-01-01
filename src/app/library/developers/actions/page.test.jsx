// מסך הפעולות: כבוי כברירת מחדל (404); מפתח/מנהל כללי בלבד (התפקיד מה-DB); מצב תוכנית בלבד כברירת מחדל,
// ו"ביצוע" מושבת בו; "תוכנית" שולחת לשרת את הערך הנוכחי שהוצג, ו-409 מציג את הערך ב-GitHub עם אפשרות לאמץ.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const state = vi.hoisted(() => ({ dbRole: 'developer', scopedApp: false }))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'u1', role: 'developer' } }) }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/db', () => ({ default: async () => {} }))
vi.mock('@/models/User', () => ({
  default: { findById: () => ({ select: () => ({ lean: async () => (state.dbRole ? { _id: 'u1', role: state.dbRole } : null) }) }) },
}))
vi.mock('@/lib/devhub/actionCredentials', async (importOriginal) => {
  const real = await importOriginal()
  return { ...real, resolveDevhubActionEnv: async () => state.scopedApp
    ? real.resolveDevhubActionEnv({ ...process.env, GITHUB_DEVHUB_USE_BOT_WRITE: '1' }, {
      getRead: () => ({ org: 'Otzaria', token: async () => 'test-reader' }),
      getWriter: () => async () => 'test-writer',
    }) : real.resolveDevhubActionEnv() }
})
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND') } }))

import DevelopersActionsPage from './page'

const KEYS = ['DEVELOPER_HUB_ENABLED', 'DEVELOPER_HUB_ACTIONS_ENABLED', 'DEVELOPER_HUB_ACTION_SET_AREA', 'DEVELOPER_HUB_ACTIONS_DRY_RUN', 'GITHUB_DEVHUB_ACTIONS_TOKEN']

describe('מסך הפעולות', () => {
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]))
  let fetchSpy
  beforeEach(() => {
    for (const k of KEYS) delete process.env[k]
    state.dbRole = 'developer'
    state.scopedApp = false
    fetchSpy = vi.spyOn(globalThis, 'fetch')
  })
  afterEach(() => {
    for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] }
    vi.restoreAllMocks()
  })

  test('בלי המתג הראשי — 404 (גם כשמתג הפעולה דלוק)', async () => {
    process.env.DEVELOPER_HUB_ENABLED = '1'
    process.env.DEVELOPER_HUB_ACTION_SET_AREA = '1'
    await expect(DevelopersActionsPage()).rejects.toThrow('NEXT_NOT_FOUND')
  })

  test('מתג דלוק אבל תפקיד רגיל ב-DB — "אין הרשאה"', async () => {
    process.env.DEVELOPER_HUB_ENABLED = '1'
    process.env.DEVELOPER_HUB_ACTIONS_ENABLED = '1'
    state.dbRole = 'user'
    render(await DevelopersActionsPage())
    expect(screen.getByText('אין לך הרשאה למסך הזה')).toBeInTheDocument()
  })

  test('מפתח: מצב תוכנית בלבד, "ביצוע" מושבת; "תוכנית" שולחת את הערך הנוכחי, ו-409 מציג את הערך ב-GitHub', async () => {
    process.env.DEVELOPER_HUB_ENABLED = '1'
    process.env.DEVELOPER_HUB_ACTIONS_ENABLED = '1'
    process.env.DEVELOPER_HUB_ACTION_SET_AREA = '1'
    fetchSpy.mockResolvedValue({ status: 409, json: async () => ({ ok: false, error: 'conflict', message: 'הערך שונה בידי מישהו אחר מאז שהדף נטען.', current: 'OCR' }) })
    const user = userEvent.setup()
    render(await DevelopersActionsPage())
    expect(screen.getByText('מצב תוכנית בלבד')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'ביצוע' })).toBeDisabled()
    await user.type(screen.getByLabelText('מאגר'), 'otzaria')
    await user.type(screen.getByLabelText('מספר issue'), '5')
    await user.type(screen.getByLabelText('הערך הנוכחי, כפי שאתם רואים אותו'), 'PDF')
    await user.click(screen.getByRole('button', { name: 'תוכנית (בלי לשלוח)' }))
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1))
    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe('/api/developers/actions')
    const body = JSON.parse(init.body)
    expect(body).toMatchObject({ action: 'set-area', repo: 'otzaria', number: 5, expected: 'PDF', dryRun: true })
    expect(await screen.findByText(/שונה בידי מישהו אחר/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'לאמץ ולבדוק שוב' }))
    expect(screen.getByLabelText('הערך הנוכחי, כפי שאתם רואים אותו')).toHaveValue('OCR')
    await user.click(screen.getByRole('button', { name: 'תוכנית (בלי לשלוח)' }))
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2))
    const retry = JSON.parse(fetchSpy.mock.calls[1][1].body)
    expect(retry.expected).toBe('OCR')
    expect(retry.idempotencyKey).not.toBe(body.idempotencyKey)
  })
  test('scoped App credentials enable the execution button, while an explicit dry-run still disables it', async () => {
    process.env.DEVELOPER_HUB_ENABLED = '1'
    process.env.DEVELOPER_HUB_ACTIONS_ENABLED = '1'
    process.env.DEVELOPER_HUB_ACTION_SET_AREA = '1'
    process.env.DEVELOPER_HUB_ACTIONS_DRY_RUN = '0'
    state.scopedApp = true
    const live = render(await DevelopersActionsPage())
    expect(screen.getByRole('button', { name: 'ביצוע' })).toBeEnabled()
    expect(screen.getByText('הפעולות כותבות ל-GitHub')).toBeInTheDocument()
    live.unmount()
    process.env.DEVELOPER_HUB_ACTIONS_DRY_RUN = '1'
    render(await DevelopersActionsPage())
    expect(screen.getByRole('button', { name: 'ביצוע' })).toBeDisabled()
  })
})
