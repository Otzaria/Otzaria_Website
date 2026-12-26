// משימות פנויות: שש קבוצות בעברית, אחראי ניתוב נפרד מהמפתח, וכפתור "קח לטיפולי" שמדבר עם ה-API (ומציג את תשובת השרת כפי שהיא).
import { afterEach, describe, expect, test, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { makeIssue } from '@/lib/devhub/hub/testing/fixtures'
import { buildFreeTasksModel } from '@/lib/devhub/automation/freeTasks'
import FreeTasksView from './FreeTasksView'
import TakeTaskButton from './TakeTaskButton'

const model = (items, ctx = {}) => buildFreeTasksModel(items, { viewerLogin: 'vol', ...ctx })
const respond = (status, body) => vi.stubGlobal('fetch', vi.fn(async () => ({ status, json: async () => body })))
afterEach(() => { vi.unstubAllGlobals() })

describe('FreeTasksView', () => {
  test('שש הקבוצות מוצגות עם ספירות; אחראי ניתוב משוער מסומן "לא רשמי", והמשימה נשארת ברשימה; משויכת לא מוצגת', () => {
    const items = [
      makeIssue({ number: 1, key: 'otzaria#1', nodeId: 'I_1', title: 'באג בחיפוש', maintainers: [{ login: 'ypl', inferred: true }] }),
      makeIssue({ number: 2, key: 'otzaria#2', nodeId: 'I_2', title: 'משימה קטנה', labels: ['good first issue'] }),
      makeIssue({ number: 3, key: 'otzaria#3', nodeId: 'I_3', title: 'חסומה', blocked: true, blockedBy: ['otzaria#1'] }),
      makeIssue({ number: 4, key: 'otzaria#4', nodeId: 'I_4', title: 'משויכת', assignees: ['x'] }),
    ]
    render(<FreeTasksView model={model(items)} />)
    for (const name of ['מוכנים לפיתוח', 'משימות התחלתיות', 'משימות מורכבות', 'ממתינים לסיווג', 'ממתינים להחלטה או למידע', 'חסומים']) expect(screen.getByRole('heading', { name: new RegExp(name) })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /מוכנים לפיתוח/ })).toHaveTextContent('(1)')
    expect(screen.getByText(/אחראי ניתוב/)).toHaveTextContent('לפי פעילות, לא רשמי')
    expect(screen.getByText('באג בחיפוש')).toBeInTheDocument()
    expect(screen.queryByText('משויכת')).not.toBeInTheDocument()
    expect(screen.getByText(/לא מוצגים: 1 כבר משויכים/)).toBeInTheDocument()
  })

  test('חסומה — הכפתור מושבת עם הסבר', () => {
    render(<FreeTasksView model={model([makeIssue({ blocked: true, title: 'חסומה' })])} />)
    expect(screen.getByRole('button', { name: 'קח לטיפולי' })).toBeDisabled()
    expect(screen.getByText('המשימה חסומה')).toBeInTheDocument()
  })

  test('אין משימות — הודעת מצב ריק', () => {
    render(<FreeTasksView model={model([])} />)
    expect(screen.getByText('אין כרגע משימות פנויות')).toBeInTheDocument()
  })
})

describe('TakeTaskButton', () => {
  const action = { id: 'take', he: 'קח לטיפולי', enabled: true }

  test('לחיצה שולחת op=take עם מפתח בקשה תקין, ומציגה את הודעת השרת (תוכנית בלבד) בלי לרענן', async () => {
    respond(200, { ok: true, outcome: 'would_take', dryRun: true, message: 'תוכנית בלבד: המשימה הייתה משויכת אליכם.' })
    const onChanged = vi.fn()
    render(<TakeTaskButton repo="otzaria" number={5} action={action} onChanged={onChanged} />)
    await userEvent.click(screen.getByRole('button', { name: 'קח לטיפולי' }))
    expect(await screen.findByText(/תוכנית בלבד/)).toBeInTheDocument()
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('/api/developers/automation')
    const body = JSON.parse(init.body)
    expect(body).toMatchObject({ op: 'take', repo: 'otzaria', number: 5 })
    expect(body.clientKey).toMatch(/^[A-Za-z0-9_-]{8,100}$/)
    expect(onChanged).not.toHaveBeenCalled()
  })

  test('נלקחה בפועל — רענון הרשימה; לא פנויה (409) — אזהרה; שגיאת רשת — הודעה בעברית', async () => {
    respond(200, { ok: true, outcome: 'taken', dryRun: false, message: 'המשימה נלקחה ושויכה אליכם.' })
    const onChanged = vi.fn()
    const first = render(<TakeTaskButton repo="otzaria" number={5} action={action} onChanged={onChanged} />)
    await userEvent.click(screen.getByRole('button', { name: 'קח לטיפולי' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1))
    first.unmount()
    respond(409, { ok: false, outcome: 'not_free', message: 'המשימה כבר אינה פנויה: משויך אליה מישהו אחר.' })
    const second = render(<TakeTaskButton repo="otzaria" number={5} action={action} />)
    await userEvent.click(screen.getByRole('button', { name: 'קח לטיפולי' }))
    expect(await screen.findByText(/כבר אינה פנויה/)).toBeInTheDocument()
    second.unmount()
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    render(<TakeTaskButton repo="otzaria" number={5} action={action} />)
    await userEvent.click(screen.getByRole('button', { name: 'קח לטיפולי' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('אין חיבור לשרת')
  })

  test('התנגשות שני מפתחים (contested) מוצגת עם ההצעה; שחרור שולח op=release', async () => {
    respond(200, { ok: true, outcome: 'contested', message: 'שני מפתחים נשויכו לאותה משימה.', suggestion: 'bob ביקש ראשון' })
    const first = render(<TakeTaskButton repo="otzaria" number={5} action={action} />)
    await userEvent.click(screen.getByRole('button', { name: 'קח לטיפולי' }))
    expect(await screen.findByText(/bob ביקש ראשון/)).toBeInTheDocument()
    first.unmount()
    respond(200, { ok: true, outcome: 'released', message: 'השיוך הוסר והמשימה פנויה.' })
    render(<TakeTaskButton repo="otzaria" number={5} action={{ id: 'release', he: 'שחרר את המשימה', enabled: true }} />)
    await userEvent.click(screen.getByRole('button', { name: 'שחרר את המשימה' }))
    await waitFor(() => expect(JSON.parse(fetch.mock.calls[0][1].body).op).toBe('release'))
  })

  test('action none — מוצג טקסט ולא כפתור', () => {
    render(<TakeTaskButton repo="otzaria" number={5} action={{ id: 'none', he: 'המשימה כבר בטיפול', enabled: false }} />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.getByText('המשימה כבר בטיפול')).toBeInTheDocument()
  })
})
