import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AssistantMessage from './AssistantMessage'
import UserMessage from './UserMessage'
import ToolActivity, { toolState } from './ToolActivity'

const base = { id: 'a1', seq: 2, kind: 'assistant', status: 'complete', text: '', thinking: '', tools: [], actions: [], model: 'claude-x', createdAt: '2026-12-22T10:00:00.000Z' }

describe('AssistantMessage', () => {
  it('Markdown עם בלוק קוד שאפשר להעתיק, ושם המודל', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<AssistantMessage message={{ ...base, text: 'הנה:\n\n```js\nconst a = 1\n```\n' }} results={new Map()} />)
    expect(screen.getByText('claude-x')).toBeInTheDocument()
    const code = screen.getByRole('region', { name: /בלוק קוד/ })
    expect(code).toHaveTextContent('const a = 1')
    await userEvent.click(screen.getByRole('button', { name: 'העתקת הקוד' }))
    expect(writeText).toHaveBeenCalledWith('const a = 1')
  })

  it('כלים עם הצלחה/כישלון לפי tool_results, ופירוט מתקפל', async () => {
    const tools = [
      { id: 't1', name: 'github_read_file', icon: 'description', label: 'קריאת site/a.js' },
      { id: 't2', name: 'github_search_code', icon: 'search', label: 'חיפוש קוד: x' },
    ]
    const results = new Map([
      ['t1', { toolUseId: 't1', isError: false, preview: 'תוכן הקובץ' }],
      ['t2', { toolUseId: 't2', isError: true, preview: 'שגיאה' }],
    ])
    render(<AssistantMessage message={{ ...base, tools, text: 'סיום' }} results={results} />)
    const list = screen.getByRole('list', { name: 'פעילות כלים' })
    expect(within(list).getByText('(הצליח)')).toBeInTheDocument()
    expect(within(list).getByText('(נכשל)')).toBeInTheDocument()
    await userEvent.click(within(list).getByRole('button', { name: /קריאת site\/a.js/ }))
    expect(screen.getByText('תוכן הקובץ')).toBeInTheDocument()
  })

  it('חשיבה מקופלת, הודעות fallback/compacted ושגיאה עם נסה שוב', async () => {
    const onRetry = vi.fn()
    render(<AssistantMessage message={{ ...base, status: 'error', error: 'השירות עמוס', thinking: 'שוקל…', fallback: true, compacted: true }} results={new Map()} canRetry onRetry={onRetry} />)
    expect(screen.getByText('התשובה הושלמה במודל חלופי')).toBeInTheDocument()
    expect(screen.getByText(/ההקשר הקודם של השיחה סוכם/)).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('השירות עמוס')
    const toggle = screen.getByRole('button', { name: /חשיבה/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(toggle)
    expect(screen.getByText('שוקל…')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'נסה שוב' }))
    expect(onRetry).toHaveBeenCalled()
  })

  it('בזמן כתיבה — בלי פעולות העתקה/הסתעפות, ו"חושב…" לפני טקסט', () => {
    render(<AssistantMessage message={{ ...base, status: 'streaming' }} results={new Map()} onFork={() => {}} />)
    expect(screen.getByText('חושב…')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'הסתעפות מכאן' })).not.toBeInTheDocument()
  })

  it('כרטיס אישור לפעולה ממתינה מעביר את ההכרעה', async () => {
    const onDecide = vi.fn().mockResolvedValue(undefined)
    const action = { toolUseId: 'tu1', name: 'github_create_pull_request', status: 'pending', preview: { repo: 'Otzaria/site', head: 'feat', base: 'main', title: 'PR', body: '', files: [] } }
    render(<AssistantMessage message={{ ...base, status: 'awaiting_approval', actions: [action] }} results={new Map()} onDecide={onDecide} />)
    await userEvent.click(screen.getByRole('button', { name: /דחייה/ }))
    expect(onDecide).toHaveBeenCalledWith(action, 'reject')
  })
})

describe('UserMessage', () => {
  const msg = { id: 'u1', seq: 1, kind: 'user', text: 'שלום עולם', userName: 'דנה', attachments: [{ id: 'f1', filename: 'a.pdf', kind: 'pdf', size: 1000 }], createdAt: '2026-12-22T10:00:00.000Z' }

  it('שם השולח, הטקסט והקבצים', () => {
    render(<UserMessage message={msg} />)
    expect(screen.getByRole('article', { name: 'הודעה של דנה' })).toHaveTextContent('שלום עולם')
    expect(screen.getByRole('link', { name: /a\.pdf/ })).toHaveAttribute('href', '/api/ai/attachments/f1')
  })

  it('עריכה — הסבר על ההסתעפות, ושליחת הנוסח החדש', async () => {
    const onEdit = vi.fn().mockResolvedValue({ ok: true })
    render(<UserMessage message={msg} onEdit={onEdit} />)
    await userEvent.click(screen.getByRole('button', { name: 'עריכה בהסתעפות חדשה' }))
    expect(screen.getByText(/העריכה תיצור הסתעפות חדשה — השיחה המקורית נשמרת/)).toBeInTheDocument()
    expect(screen.getByText(/הקבצים שצורפו להודעה המקורית לא יצורפו/)).toBeInTheDocument()
    const box = screen.getByRole('textbox', { name: 'עריכת ההודעה' })
    await userEvent.clear(box)
    await userEvent.type(box, 'נוסח חדש')
    await userEvent.click(screen.getByRole('button', { name: 'שליחה בהסתעפות חדשה' }))
    expect(onEdit).toHaveBeenCalledWith('נוסח חדש')
    expect(screen.queryByRole('textbox', { name: 'עריכת ההודעה' })).not.toBeInTheDocument()
  })

  it('הודעה שנשלחת — בלי פעולות', () => {
    render(<UserMessage message={{ ...msg, attachments: [] }} pending onEdit={() => {}} onFork={() => {}} />)
    expect(screen.getByText('· נשלחת…')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})

describe('toolState', () => {
  it('מצבי כלי', () => {
    expect(toolState({}, { isError: true }, false)).toBe('error')
    expect(toolState({}, { isError: false }, true)).toBe('ok')
    expect(toolState({}, undefined, true)).toBe('running')
    expect(toolState({ server: true }, undefined, false)).toBe('done')
  })

  it('פעולת כתיבה שממתינה לאישור, וכלי שלא רץ כי התשובה נעצרה/נכשלה', () => {
    const write = { name: 'github_commit_changes' }
    const read = { name: 'github_read_file' }
    expect(toolState(write, undefined, false, 'awaiting_approval')).toBe('awaiting')
    // כלי קריאה בתשובה שממתינה — כבר רץ; התוצאה שלו בטיוטה ולא בהודעת tool_results
    expect(toolState(read, undefined, false, 'awaiting_approval')).toBe('done')
    expect(toolState(read, undefined, false, 'stopped')).toBe('skipped')
    expect(toolState(read, undefined, false, 'error')).toBe('skipped')
    // כלי שרת (חיפוש ברשת) רץ בצד Anthropic ואין לו הודעת תוצאה — לא "לא בוצע"
    expect(toolState({ name: 'web_search', server: true }, undefined, false, 'stopped')).toBe('done')
    expect(toolState(read, { isError: false }, false, 'stopped')).toBe('ok')
  })
})

describe('ToolActivity', () => {
  it('כלי שלא רץ בתשובה שנעצרה מסומן "לא בוצע", בלי ספינר', () => {
    render(<ToolActivity tools={[{ id: 't1', name: 'github_read_file', icon: 'description', label: 'קריאת a/b' }]} results={new Map()} messageStatus="stopped" />)
    const row = screen.getByText('קריאת a/b').closest('li')
    expect(row).toHaveTextContent('לא בוצע')
    expect(row.querySelector('[role="status"], .animate-spin')).toBeNull()
  })
})
