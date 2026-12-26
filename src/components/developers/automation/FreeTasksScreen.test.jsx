// מסך "משימות פנויות": אחראי ניתוב (route:<תור>) נפרד מהמפתח המבצע, שלמות הרשימה, כשל בבקשות ממתינות, ורענון אחרי לקיחה.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { makeIssue } from '@/lib/devhub/hub/testing/fixtures'
import { buildFreeTasksModel } from '@/lib/devhub/automation/freeTasks'
import FreeTasksScreen from './FreeTasksScreen'

const nav = vi.hoisted(() => ({ refresh: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => nav, useSearchParams: () => null }))
beforeEach(() => { nav.refresh.mockClear(); window.history.replaceState(null, '', '/') })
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

  describe('רשימה ארוכה', () => {
    const many = [
      ...Array.from({ length: 45 }, (_, i) => makeIssue({ number: i + 1, key: `otzaria#${i + 1}`, nodeId: `I_${i + 1}`, title: `משימה ${i + 1}`, repo: 'otzaria', repoHe: 'אוצריא' })),
      makeIssue({ number: 90, key: 'Otzaria_Website#90', nodeId: 'I_90', title: 'עמוד הבית', repo: 'Otzaria_Website', repoHe: 'אתר אוצריא' }),
      makeIssue({ number: 91, key: 'linker#91', nodeId: 'I_91', title: 'קישורים', repo: 'linker', repoHe: 'הלינקר' }),
    ]
    const show = () => render(<FreeTasksScreen model={model(many)} partial={false} reasons={[]} />)
    const rows = () => screen.getAllByRole('button', { name: 'קח לטיפולי' })

    test('בכל קבוצה מוצגות 20 שורות, והשאר בלחיצה; הספירה בכותרת מלאה', async () => {
      const user = userEvent.setup()
      show()
      expect(screen.getByRole('heading', { name: /\(47\)/ })).toBeInTheDocument()
      expect(rows()).toHaveLength(20)
      await user.click(screen.getByRole('button', { name: /^הצגת עוד 20/ }))
      expect(rows()).toHaveLength(40)
      await user.click(screen.getByRole('button', { name: /^הצגת עוד 7/ }))
      expect(rows()).toHaveLength(47)
      expect(screen.queryByRole('button', { name: /^הצגת עוד/ })).toBeNull()
    })

    test('חיפוש לפי כותרת, מספר ומאגר, ונשמר בכתובת', async () => {
      const user = userEvent.setup()
      show()
      const search = screen.getByLabelText('חיפוש משימה פנויה')
      for (const q of ['עמוד הבית', '#90', 'Otzaria_Website', 'אתר אוצריא']) {
        await user.clear(search)
        await user.type(search, `${q}{Enter}`)
        await waitFor(() => expect(rows()).toHaveLength(1))
        expect(screen.getByText('עמוד הבית')).toBeInTheDocument()
      }
      expect(new URLSearchParams(window.location.search).get('q')).toBe('אתר אוצריא')
      await user.clear(search)
      await user.type(search, 'זזזז{Enter}')
      expect(await screen.findByText('אין משימות פנויות שמתאימות לסינון')).toBeInTheDocument()
    })

    test('כמה מאגרים יחד', async () => {
      const user = userEvent.setup()
      show()
      await user.click(screen.getByRole('button', { name: /^מאגרים/ }))
      const list = screen.getByRole('listbox')
      await user.click(within(list).getByRole('option', { name: /אתר אוצריא/ }))
      await user.click(within(list).getByRole('option', { name: /הלינקר/ }))
      expect(rows()).toHaveLength(2)
      expect(new URLSearchParams(window.location.search).get('repos').split(',').sort()).toEqual(['Otzaria_Website', 'linker'])
    })
  })
})
