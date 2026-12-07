// מסך "משימות פנויות": אחראי ניתוב (route:<תור>) נפרד מהמפתח המבצע, שלמות הרשימה, כשל בבקשות ממתינות, ורענון אחרי לקיחה.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { makeIssue } from '@/lib/devhub/hub/testing/fixtures'
import { buildFreeTasksModel } from '@/lib/devhub/automation/freeTasks'
import FreeTasksScreen from './FreeTasksScreen'

const nav = vi.hoisted(() => ({ refresh: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => nav }))
beforeEach(() => nav.refresh.mockClear())
afterEach(() => vi.unstubAllGlobals())

const QUEUES = { search: { he: 'חיפוש', owners: ['maint'] } }
const model = (items) => buildFreeTasksModel(items, { viewerLogin: 'vol', queues: QUEUES })
const items = [makeIssue({ number: 1, key: 'otzaria#1', nodeId: 'I_1', title: 'באג בחיפוש', labels: ['route:search'] })]

describe('FreeTasksScreen', () => {
  test('מסביר שאחראי ניתוב אינו המפתח, ומציג את התור ואת "אין (פנויה)" בנפרד', () => {
    render(<FreeTasksScreen model={model(items)} partial={false} reasons={[]} fetchedAt="2026-12-06T10:00:00Z" />)
    expect(screen.getByText('אחראי ניתוב אינו המפתח שמבצע')).toBeInTheDocument()
    expect(screen.getByText('באג בחיפוש')).toBeInTheDocument()
    expect(document.body).toHaveTextContent('route:search')
    expect(document.body).toHaveTextContent('אין (פנויה)')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('רשימה חלקית: אזהרה עם הסיבות; כשל בבקשות ממתינות: אזהרה נפרדת', () => {
    render(<FreeTasksScreen model={model(items)} partial reasons={[{ code: 'truncated', he: 'במאגר otzaria יש יותר פריטים.' }]} claimsFailed />)
    const alerts = screen.getAllByRole('alert')
    expect(alerts).toHaveLength(2)
    expect(alerts[0]).toHaveTextContent('הרשימה חלקית')
    expect(alerts[0]).toHaveTextContent('במאגר otzaria יש יותר פריטים.')
    expect(alerts[1]).toHaveTextContent('בקשות לקיחה שממתינות לאישור')
  })

  test('לקיחה מוצלחת מרעננת את הנתונים מהשרת; תוכנית בלבד — לא מרעננת', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200, json: async () => ({ ok: true, outcome: 'would_take', dryRun: true, message: 'תוכנית בלבד.' }) })))
    render(<FreeTasksScreen model={model(items)} partial={false} reasons={[]} />)
    await user.click(screen.getByRole('button', { name: 'קח לטיפולי' }))
    expect(await screen.findByText(/תוכנית בלבד/)).toBeInTheDocument()
    expect(nav.refresh).not.toHaveBeenCalled()
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200, json: async () => ({ ok: true, outcome: 'taken', dryRun: false, message: 'נלקחה.' }) })))
    await user.click(screen.getByRole('button', { name: 'קח לטיפולי' }))
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1))
  })
})
