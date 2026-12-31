// משימות פנויות: כבוי כברירת מחדל (404 גם כשהמתג הראשי דלוק), "לא מוגדר" בלי טוקן, כשל טעינה בלי פרטים, והצלחה עם אחראי ניתוב נפרד.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { makeIssue } from '@/lib/devhub/hub/testing/fixtures'
import { buildFreeTasksModel } from '@/lib/devhub/automation/freeTasks'

vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND') }, useSearchParams: () => null, useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/lib/devhub/serverContext', () => ({ devhubGithubContext: vi.fn() }))
vi.mock('@/lib/devhub/automation/serverStore', () => ({ getAutomationStore: () => ({ list: async () => [], get: async () => null }) }))

import DevelopersFreeTasksPage from './page'

const KEYS = ['DEVELOPER_HUB_ENABLED', 'DEVELOPER_HUB_AUTOMATION_ENABLED', 'DEVELOPER_HUB_AUTOMATION_TAKE']
const ctx = { configured: true, github: {}, access: {}, config: { org: 'Otzaria' }, identity: { login: 'vol' }, session: { user: { id: 'u1' } } }
const loaded = { model: buildFreeTasksModel([makeIssue({ number: 1, nodeId: 'I_1', title: 'באג בחיפוש', labels: ['route:search'] })], { viewerLogin: 'vol', queues: { search: { he: 'חיפוש', owners: ['maint'] } } }), partial: false, reasons: [], fetchedAt: '2026-12-06T10:00:00Z', claimsFailed: false }

describe('DevelopersFreeTasksPage', () => {
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]))
  beforeEach(() => { for (const k of KEYS) delete process.env[k] })
  afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] } vi.restoreAllMocks() })
  const on = () => { process.env.DEVELOPER_HUB_ENABLED = '1'; process.env.DEVELOPER_HUB_AUTOMATION_ENABLED = '1'; process.env.DEVELOPER_HUB_AUTOMATION_TAKE = '1' }

  test.each([
    ['הכול כבוי', {}],
    ['מתג הלקיחה בלבד', { DEVELOPER_HUB_AUTOMATION_TAKE: '1' }],
    ['מתג האוטומציה בלי מתג הלקיחה', { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_AUTOMATION_ENABLED: '1' }],
    ['המתג הראשי של האזור כבוי', { DEVELOPER_HUB_AUTOMATION_ENABLED: '1', DEVELOPER_HUB_AUTOMATION_TAKE: '1' }],
  ])('%s — 404', async (_name, env) => {
    Object.assign(process.env, env)
    const load = vi.fn()
    await expect(DevelopersFreeTasksPage({ deps: { context: async () => ctx, load } })).rejects.toThrow('NEXT_NOT_FOUND')
    expect(load).not.toHaveBeenCalled()
  })

  test('דלוק, בלי טוקן: "לא מוגדר"', async () => {
    on()
    render(await DevelopersFreeTasksPage({ deps: { context: async () => ({ configured: false }), load: vi.fn() } }))
    expect(screen.getByText('משימות פנויות: לא מוגדר')).toBeInTheDocument()
  })

  test('דלוק: מציג את המשימה עם אחראי הניתוב, ומעביר ל-loader את הצופה, התורים וה-store', async () => {
    on()
    const load = vi.fn(async () => loaded)
    render(await DevelopersFreeTasksPage({ deps: { context: async () => ctx, load } }))
    expect(screen.getByText('באג בחיפוש')).toBeInTheDocument()
    expect(screen.getByText('אחראי ניתוב אינו המפתח שמבצע')).toBeInTheDocument()
    expect(load).toHaveBeenCalledWith(expect.objectContaining({ org: 'Otzaria', viewerLogin: 'vol', queues: expect.any(Object), store: expect.objectContaining({ list: expect.any(Function) }) }))
  })

  test('כשל טעינה: הודעה בלי פרטי השגיאה', async () => {
    on()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(await DevelopersFreeTasksPage({ deps: { context: async () => ctx, load: async () => { throw new Error('ghp_SECRET') } } }))
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('ghp_SECRET')
  })
})
