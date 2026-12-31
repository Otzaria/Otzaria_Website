// מסך ההעברה (לקוח): תצוגה מקדימה דרך /api/developers/transfer בלבד, "אשרו" רק כשחבילת הפעולות פעילה, אימות אחרי, ושגיאות בעברית.
import { afterEach, describe, expect, test, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { buildTransferPreview } from '@/lib/devhub/transfer/preflight'
import { verifyTransferOutcome } from '@/lib/devhub/transfer/verify'
import TransferScreen from './TransferScreen'

const src = { repo: 'otzaria', number: 12, nodeId: 'I_12', title: 'ספר חסר', url: 'https://github.com/Otzaria/otzaria/issues/12', state: 'open', visibility: 'public', body: 'גוף', labels: ['bug'], assignees: ['dev-a'], milestone: null, issueType: null, projectItems: [], linkedPrs: [], reportLink: null, commentsCount: 1 }
const tgt = { repo: 'otzaria-library', found: true, archived: false, visibility: 'public', issuesEnabled: true, labels: ['bug'], assignableLogins: ['dev-a'], issueTypes: [], milestones: [] }
const preview = buildTransferPreview({ source: src, target: tgt, viewer: { sourcePermission: 'write', targetPermission: 'write' }, env: {} })

const reply = (body, status = 200) => ({ status, json: async () => body })
const fill = async (user) => {
  await user.type(screen.getByLabelText('מאגר המקור'), 'otzaria')
  await user.type(screen.getByLabelText('מספר ה-issue'), '12')
  await user.type(screen.getByLabelText('מאגר היעד'), 'otzaria-library')
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('TransferScreen', () => {
  test('בלי קלט תקין אי אפשר לבקש תצוגה מקדימה, ובטעינה אין שום בקשה', () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    render(<TransferScreen />)
    expect(screen.getByRole('button', { name: 'תצוגה מקדימה' })).toBeDisabled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test('תצוגה מקדימה: POST ל-/api/developers/transfer עם transfer-preview בלבד, והפאנל מוצג; בלי חבילת פעולות אין כפתור אישור', async () => {
    const user = userEvent.setup()
    const fetchMock = vi.fn(async () => reply({ ok: true, result: 'preview', preview, snapshotKey: 'sabc12345' }))
    vi.stubGlobal('fetch', fetchMock)
    render(<TransferScreen />)
    await fill(user)
    await user.click(screen.getByRole('button', { name: 'תצוגה מקדימה' }))
    expect(await screen.findByRole('region', { name: 'תצוגה מקדימה להעברה' })).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/developers/transfer')
    expect(JSON.parse(init.body)).toEqual({ op: 'transfer-preview', repo: 'otzaria', number: 12, targetRepo: 'otzaria-library' })
    expect(screen.queryByRole('button', { name: 'אשרו העברה' })).toBeNull()
    expect(screen.getByText(/ביצוע ההעברה עצמה מוצג רק כשחבילת הפעולות פעילה/)).toBeInTheDocument()
    expect(screen.getByLabelText('מפתח האימות (מהתצוגה המקדימה)')).toHaveValue('sabc12345')
  })

  test('חבילת הפעולות פעילה: "אשרו העברה" שולח approve-transfer עם מפתח idempotency ומציג "תוכנית בלבד" בתשובת dry-run', async () => {
    const user = userEvent.setup()
    const fetchMock = vi.fn(async (url) => (String(url).endsWith('/transfer') ? reply({ ok: true, result: 'preview', preview, snapshotKey: 'sabc12345' }) : reply({ ok: true, result: 'dry-run' })))
    vi.stubGlobal('fetch', fetchMock)
    render(<TransferScreen actionsEnabled />)
    await fill(user)
    await user.click(screen.getByRole('button', { name: 'תצוגה מקדימה' }))
    await user.click(await screen.findByRole('button', { name: 'אשרו העברה' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe('/api/developers/actions')
    const body = JSON.parse(init.body)
    expect(body).toMatchObject({ action: 'approve-transfer', repo: 'otzaria', number: 12, targetRepo: 'otzaria-library', expected: 'otzaria' })
    expect(body.idempotencyKey).toMatch(/^[A-Za-z0-9_-]{8,100}$/)
    expect(await screen.findByText(/תוכנית בלבד: לא נשלח דבר ל-GitHub/)).toBeInTheDocument()
  })

  test('שגיאת שרת (חסום / אין הרשאה) מוצגת בעברית כהתראה, בלי פאנל', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', vi.fn(async () => reply({ ok: false, error: 'github_not_linked', message: 'כדי לבצע פעולה צריך חשבון GitHub מקושר לחשבון באתר.' }, 403)))
    render(<TransferScreen />)
    await fill(user)
    await user.click(screen.getByRole('button', { name: 'תצוגה מקדימה' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('חשבון GitHub מקושר')
    expect(screen.queryByRole('region', { name: 'תצוגה מקדימה להעברה' })).toBeNull()
  })

  test('אין חיבור לשרת — הודעת רשת בעברית', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    render(<TransferScreen />)
    await fill(user)
    await user.click(screen.getByRole('button', { name: 'תצוגה מקדימה' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('אין חיבור לשרת')
  })

  test('אימות אחרי: transfer-verify עם מפתח התצוגה המקדימה, ו"לא ידוע" אינו עבר', async () => {
    const user = userEvent.setup()
    const verification = verifyTransferOutcome({ expected: preview.snapshot.expected, before: { repo: 'otzaria', number: 12, nodeId: 'I_12', commentsCount: 1, report: null }, after: { issue: null, oldUrlRedirectsTo: null } })
    const fetchMock = vi.fn(async () => reply({ ok: true, result: 'verification', verification, location: null }))
    vi.stubGlobal('fetch', fetchMock)
    render(<TransferScreen />)
    await user.type(screen.getByLabelText('מאגר המקור'), 'otzaria')
    await user.type(screen.getByLabelText('מספר ה-issue'), '12')
    await user.type(screen.getByLabelText('מפתח האימות (מהתצוגה המקדימה)'), 'sabc12345')
    await user.click(screen.getByRole('button', { name: 'אימות' }))
    expect(await screen.findByRole('region', { name: 'אימות אחרי העברה' })).toBeInTheDocument()
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ op: 'transfer-verify', repo: 'otzaria', number: 12, snapshotKey: 'sabc12345' })
    expect(screen.queryByText('כל הבדיקות עברו')).toBeNull()
  })
})

describe('TransferScreen: משוב על פעולה שנכשלה נשאר בטווח הראייה', () => {
  test('אחרי "אשרו העברה" שנכשלה (התצוגה המקדימה ארוכה והכפתור בתחתיתה) ההודעה מוצגת ונגללת לתצוגה', async () => {
    const user = userEvent.setup()
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    const fetchMock = vi.fn(async (url) => (String(url).endsWith('/transfer')
      ? reply({ ok: true, result: 'preview', preview, snapshotKey: 'sabc12345' })
      : reply({ ok: false, error: 'github_error', message: 'GitHub לא ענה. נסו שוב.' }, 502)))
    vi.stubGlobal('fetch', fetchMock)
    render(<TransferScreen actionsEnabled />)
    await fill(user)
    await user.click(screen.getByRole('button', { name: 'תצוגה מקדימה' }))
    scroll.mockClear()
    await user.click(await screen.findByRole('button', { name: 'אשרו העברה' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('GitHub לא ענה')
    await waitFor(() => expect(scroll).toHaveBeenCalled())
    delete Element.prototype.scrollIntoView
  })
})

test('changing source or target invalidates the old transfer confirmation', async () => {
  const user = userEvent.setup()
  vi.stubGlobal('fetch', vi.fn(async () => reply({ ok: true, result: 'preview', preview, snapshotKey: 'sabc12345' })))
  render(<TransferScreen actionsEnabled />)
  await fill(user)
  await user.click(screen.getByRole('button', { name: 'תצוגה מקדימה' }))
  expect(await screen.findByRole('button', { name: 'אשרו העברה' })).toBeInTheDocument()
  await user.type(screen.getByLabelText('מאגר היעד'), '-other')
  expect(screen.queryByRole('button', { name: 'אשרו העברה' })).toBeNull()
})

test('clone execution sends the same edits that produced the approved digest', async () => {
  const { buildClonePlan } = await import('@/lib/devhub/transfer/clone')
  const user = userEvent.setup()
  const fetchMock = vi.fn(async (_url, init) => {
    const b = JSON.parse(init.body)
    return b.op === 'clone-preview'
      ? reply({ ok: true, plan: buildClonePlan({ source: src, target: tgt, edits: b.edits || {} }), digest: 'approved-digest' })
      : reply({ ok: true, result: 'dry-run' })
  })
  vi.stubGlobal('fetch', fetchMock)
  render(<TransferScreen cloneEnabled />)
  await fill(user)
  await user.click(screen.getByRole('radio', { name: 'שכפול' }))
  await user.click(screen.getByRole('button', { name: 'תצוגה מקדימה' }))
  const title = await screen.findByLabelText('כותרת')
  await user.clear(title)
  await user.type(title, 'edited title')
  await user.click(screen.getByRole('button', { name: 'רענן תצוגה מקדימה' }))
  await user.click(await screen.findByRole('button', { name: 'שכפלו' }))
  expect(JSON.parse(fetchMock.mock.calls.at(-1)[1].body)).toMatchObject({ op: 'clone', digest: 'approved-digest', edits: { title: 'edited title' } })
})

test('split is connected to preview and execution, and partial retries preserve exact request identity', async () => {
  const { buildSplitPlan } = await import('@/lib/devhub/transfer/split')
  const user = userEvent.setup()
  let writes = 0
  const fetchMock = vi.fn(async (_url, init) => {
    const b = JSON.parse(init.body)
    if (b.op === 'split-preview') return reply({ ok: true, plan: buildSplitPlan({ parent: src, children: b.children, targets: { 'otzaria-library': tgt }, requestKey: b.requestKey }), digest: 'split-digest' })
    writes += 1
    return reply({ ok: true, result: writes === 1 ? 'partial' : 'done', children: [{ key: 'c1', status: 'attached', number: 101 }] }, writes === 1 ? 207 : 200)
  })
  vi.stubGlobal('fetch', fetchMock)
  render(<TransferScreen splitEnabled />)
  await user.click(screen.getByRole('radio', { name: 'פיצול' }))
  await user.type(screen.getByLabelText('מאגר המקור'), 'otzaria')
  await user.type(screen.getByLabelText('מספר ה-issue'), '12')
  for (const i of [1, 2]) {
    await user.type(screen.getByLabelText(`מאגר למשימה ${i}`), 'otzaria-library')
    await user.type(screen.getByLabelText(`כותרת למשימה ${i}`), `task ${i}`)
    await user.type(screen.getByLabelText(`תכולה למשימה ${i}`), `scope ${i}`)
  }
  await user.click(screen.getByRole('button', { name: 'תצוגה מקדימה' }))
  await user.click(await screen.findByRole('button', { name: 'בצעו פיצול' }))
  await user.click(await screen.findByRole('button', { name: 'המשך פיצול' }))
  expect(await screen.findByRole('button', { name: 'פיצול נוסף' })).toBeInTheDocument()
  const [previewBody, first, second] = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body))
  expect(first).toEqual({ ...previewBody, op: 'split', digest: 'split-digest' })
  expect(second).toEqual(first)
})

test('a rejected split confirmation releases the form for a new preview', async () => {
  const { buildSplitPlan } = await import('@/lib/devhub/transfer/split')
  const user = userEvent.setup()
  const fetchMock = vi.fn(async (_url, init) => {
    const body = JSON.parse(init.body)
    if (body.op === 'split') return reply({ ok: false, error: 'conflict', message: 'התצוגה המקדימה השתנתה' }, 409)
    return reply({ ok: true, plan: buildSplitPlan({ parent: src, children: body.children,
      targets: { 'otzaria-library': tgt }, requestKey: body.requestKey }), digest: 'split-digest' })
  })
  vi.stubGlobal('fetch', fetchMock)
  render(<TransferScreen splitEnabled />)
  await user.click(screen.getByRole('radio', { name: 'פיצול' }))
  await user.type(screen.getByLabelText('מאגר המקור'), 'otzaria')
  await user.type(screen.getByLabelText('מספר ה-issue'), '12')
  for (const i of [1, 2]) {
    await user.type(screen.getByLabelText(`מאגר למשימה ${i}`), 'otzaria-library')
    await user.type(screen.getByLabelText(`כותרת למשימה ${i}`), `task ${i}`)
    await user.type(screen.getByLabelText(`תכולה למשימה ${i}`), `scope ${i}`)
  }
  const previewButton = screen.getByRole('button', { name: 'תצוגה מקדימה' })
  await user.click(previewButton)
  await user.click(await screen.findByRole('button', { name: 'בצעו פיצול' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('התצוגה המקדימה השתנתה')
  expect(screen.getByLabelText('מאגר המקור')).toBeEnabled()
  await user.click(previewButton)
  expect(await screen.findByRole('button', { name: 'בצעו פיצול' })).toBeEnabled()
  const requests = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body))
  expect(requests[2].requestKey).not.toBe(requests[0].requestKey)
})
