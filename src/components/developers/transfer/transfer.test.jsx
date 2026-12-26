// רכיבי ההעברה / השכפול / הפיצול: טקסט בעברית, חוסמים מנטרלים את כפתור האישור, וחוזי הקריאה חזרה (digest, המשך).
import { describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { buildTransferPreview } from '@/lib/devhub/transfer/preflight'
import { verifyTransferOutcome } from '@/lib/devhub/transfer/verify'
import { buildClonePlan } from '@/lib/devhub/transfer/clone'
import { buildSplitPlan } from '@/lib/devhub/transfer/split'
import TransferPreviewPanel from './TransferPreviewPanel'
import TransferVerificationReport from './TransferVerificationReport'
import ClonePanel from './ClonePanel'
import SplitPanel from './SplitPanel'

const src = { repo: 'otzaria', number: 12, nodeId: 'I_12', title: 'ספר חסר', url: 'https://github.com/Otzaria/otzaria/issues/12', state: 'open', visibility: 'public', body: 'גוף', labels: ['bug', 'from-app'], assignees: ['dev-a', 'dev-b'], milestone: 'v1', issueType: null, projectItems: [{ projectNumber: 2, status: 'בעבודה' }], linkedPrs: [], reportLink: { reportId: 'rep-1' }, commentsCount: 1 }
const tgt = { repo: 'otzaria-library', found: true, archived: false, visibility: 'public', issuesEnabled: true, labels: ['bug'], assignableLogins: ['dev-a'], issueTypes: [], milestones: [{ title: 'v2', number: 3 }] }
const viewer = { sourcePermission: 'write', targetPermission: 'write' }

describe('TransferPreviewPanel', () => {
  test('דיווח אמיתי בלי תיקון מאומת: חסום, כפתור האישור מושבת, והסיבה מוצגת בעברית', () => {
    const preview = buildTransferPreview({ source: src, target: tgt, viewer, env: {} })
    const onConfirm = vi.fn()
    render(<TransferPreviewPanel preview={preview} snapshotKey="sabc" onConfirm={onConfirm} />)
    expect(screen.getByText('חסום')).toBeInTheDocument()
    expect(screen.getByText(/לא אומת בפיילוט/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'אשרו העברה' })).toBeDisabled()
    expect(screen.getByText(/מפתח האימות/)).toBeInTheDocument()
  })

  test('issue רגיל: אפשר לאשר, והאישור קורא ל-onConfirm', async () => {
    const preview = buildTransferPreview({ source: { ...src, labels: ['bug'], reportLink: null }, target: tgt, viewer, env: {} })
    const onConfirm = vi.fn()
    render(<TransferPreviewPanel preview={preview} onConfirm={onConfirm} />)
    await userEvent.click(screen.getByRole('button', { name: 'אשרו העברה' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(screen.getByText('אפשר להמשיך')).toBeInTheDocument()
  })
})

describe('TransferVerificationReport', () => {
  test('"לא ידוע" מוצג ואינו נספר כעבר', () => {
    const v = verifyTransferOutcome({ expected: { targetRepo: 'x' }, before: { repo: 'a', number: 1 }, after: { issue: { repo: 'x', number: 2, state: 'open', labels: [], assignees: [], projectItems: [] } } })
    render(<TransferVerificationReport verification={v} />)
    expect(screen.getAllByText('לא ידוע').length).toBeGreaterThan(0)
    expect(screen.getByText(/לא ידועות/)).toBeInTheDocument()
  })
})

describe('ClonePanel', () => {
  const plan = buildClonePlan({ source: { ...src, labelKinds: { bug: 'classification' } }, target: tgt, edits: {} })

  test('מציג מה לא הועתק, ושולח את ה-digest בביצוע', async () => {
    const onExecute = vi.fn()
    render(<ClonePanel plan={plan} digest="d1" onExecute={onExecute} />)
    expect(screen.getByText(/תווית from-app/)).toBeInTheDocument()
    expect(screen.getByText(/התגובות של אחרים לא מועתקות/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'שכפלו' }))
    expect(onExecute).toHaveBeenCalledWith({ digest: 'd1' })
  })

  test('עריכת הכותרת נשלחת לרענון התצוגה', async () => {
    const onPreview = vi.fn()
    render(<ClonePanel plan={plan} onPreview={onPreview} />)
    const input = screen.getByLabelText('כותרת')
    await userEvent.clear(input)
    await userEvent.type(input, 'כותרת חדשה')
    await userEvent.click(screen.getByRole('button', { name: 'רענן תצוגה מקדימה' }))
    expect(onPreview.mock.calls[0][0].title).toBe('כותרת חדשה')
  })

  test('תוכנית חסומה: כפתור השכפול מושבת', () => {
    const blocked = buildClonePlan({ source: src, target: { ...tgt, issuesEnabled: false }, edits: {} })
    render(<ClonePanel plan={blocked} onExecute={() => {}} />)
    expect(screen.getByRole('button', { name: 'שכפלו' })).toBeDisabled()
    expect(screen.getByText(/Issues של מאגר היעד כבויים/)).toBeInTheDocument()
  })
})

describe('SplitPanel', () => {
  const parent = { repo: 'otzaria', number: 100, nodeId: 'I_100', title: 'אב', url: 'https://github.com/Otzaria/otzaria/issues/100', state: 'open', visibility: 'public' }
  const t = { found: true, issuesEnabled: true, labels: [], assignableLogins: ['dev-a'], milestones: [] }
  const plan = buildSplitPlan({
    parent, targets: { a: t, b: t }, requestKey: 'req-1',
    children: [{ key: 'x', repo: 'a', title: 'משימה א', scope: 'תכולה', assignees: ['dev-a'] }, { key: 'y', repo: 'b', title: 'משימה ב', scope: 'תכולה', assignees: ['dev-a'], dependsOn: ['x'] }],
  })

  test('תצוגה מקדימה: משימות, תלות, התקדמות וחסימת סגירת האב', () => {
    render(<SplitPanel plan={plan} progress={{ total: 2, completed: 1, percent: 50 }} parentClose={{ allowed: false, he: 'אי אפשר לסגור את האב: יש 1 משימות משנה פתוחות.' }} />)
    expect(screen.getByText('משימה א')).toBeInTheDocument()
    expect(screen.getByText(/חסומה על ידי: x/)).toBeInTheDocument()
    expect(screen.getByText(/התקדמות כוללת/)).toHaveTextContent('1 מתוך 2 (50%)')
    expect(screen.getByText(/אי אפשר לסגור את האב/)).toBeInTheDocument()
  })

  test('כישלון חלקי: מצב כל משימה, הודעת התאוששות, וכפתור "המשך פיצול"', async () => {
    const onExecute = vi.fn()
    const execution = { result: 'partial', children: [{ key: 'x', status: 'attached', number: 31, url: 'https://github.com/Otzaria/a/issues/31' }, { key: 'y', status: 'failed' }] }
    render(<SplitPanel plan={plan} digest="d2" execution={execution} onExecute={onExecute} />)
    expect(screen.getByText('נוצרה ומצורפת')).toBeInTheDocument()
    expect(screen.getByText('נכשלה')).toBeInTheDocument()
    expect(screen.getByText(/ההמשך משלים רק את החסר/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'המשך פיצול' }))
    expect(onExecute).toHaveBeenCalledWith({ digest: 'd2' })
  })
})

test('editing a clone draft requires a new preview before any execution', async () => {
  const user = userEvent.setup()
  const plan = buildClonePlan({ source: src, target: tgt })
  const onExecute = vi.fn()
  render(<ClonePanel plan={plan} digest="approved" onExecute={onExecute} />)
  const title = screen.getByLabelText('כותרת')
  await user.type(title, ' changed')
  expect(screen.getByRole('button', { name: 'שכפלו' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'שכפלו' }))
  expect(onExecute).not.toHaveBeenCalled()
})
