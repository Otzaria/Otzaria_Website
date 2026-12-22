import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Composer from './Composer'
import { resetModelsCache } from './useModels'

/** XMLHttpRequest מדומה — הטסט שולט מתי ההעלאה מסתיימת */
class MockXHR {
  static instances = []
  constructor() {
    this.upload = {}
    this.status = 0
    this.responseText = ''
    MockXHR.instances.push(this)
  }
  open(method, url) {
    this.method = method
    this.url = url
  }
  send(body) {
    this.body = body
  }
  abort() {
    this.onabort?.()
  }
  respond(status, body) {
    this.status = status
    this.responseText = JSON.stringify(body)
    this.onload?.()
  }
}

const MODELS = [
  { id: 'sonnet', label: 'Claude Sonnet', description: 'מהיר' },
  { id: 'opus', label: 'Claude Opus', description: 'חזק' },
]
const DRAFT_KEY = 'ai-chat:draft:test'
const pdf = (name = 'דוח.pdf') => new File([new Uint8Array(100)], name, { type: 'application/pdf' })

function setup(props = {}) {
  const onSend = props.onSend ?? vi.fn(async () => ({ ok: true }))
  const utils = render(<Composer draftKey={DRAFT_KEY} onSend={onSend} {...props} />)
  const textarea = screen.getByRole('textbox', { name: 'הודעה' })
  return { ...utils, onSend, textarea, user: userEvent.setup() }
}
const sendButton = () => screen.getByRole('button', { name: 'שליחה' })

describe('Composer', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetModelsCache()
    MockXHR.instances = []
    vi.stubGlobal('XMLHttpRequest', MockXHR)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ models: MODELS, defaultModel: 'sonnet' }) }))
    )
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('Enter שולח פעם אחת עם הטקסט המקוצץ והמודל', async () => {
    const { textarea, onSend, user } = setup()
    await screen.findByRole('button', { name: /מודל Claude Sonnet/ })
    await user.type(textarea, '  שלום עולם  ')
    await user.keyboard('{Enter}')
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(onSend).toHaveBeenCalledWith({ text: 'שלום עולם', attachmentIds: [], attachments: [], model: 'sonnet' })
  })

  it('Shift+Enter לא שולח', async () => {
    const { textarea, onSend, user } = setup()
    await user.type(textarea, 'שורה{Shift>}{Enter}{/Shift}')
    expect(onSend).not.toHaveBeenCalled()
  })

  it('בזמן הרכבת תווים (IME) Enter לא שולח', async () => {
    const { textarea, onSend, user } = setup()
    await user.type(textarea, 'こんにちは')
    fireEvent.keyDown(textarea, { key: 'Enter', isComposing: true })
    fireEvent.keyDown(textarea, { key: 'Enter', keyCode: 229 })
    expect(onSend).not.toHaveBeenCalled()
  })

  it('שני Enter מהירים — שליחה אחת', async () => {
    let resolve
    const onSend = vi.fn(() => new Promise((r) => (resolve = r)))
    const { textarea } = setup({ onSend })
    fireEvent.change(textarea, { target: { value: 'שלום' } })
    fireEvent.keyDown(textarea, { key: 'Enter' })
    fireEvent.keyDown(textarea, { key: 'Enter' })
    expect(onSend).toHaveBeenCalledTimes(1)
    await act(async () => resolve({ ok: true }))
  })

  it('אחרי שליחה מוצלחת — השדה מתרוקן והטיוטה נמחקת', async () => {
    const { textarea, user } = setup()
    await user.type(textarea, 'טיוטה')
    await waitFor(() => expect(window.localStorage.getItem(DRAFT_KEY)).toBe('טיוטה'))
    await user.click(sendButton())
    await waitFor(() => expect(textarea).toHaveValue(''))
    expect(window.localStorage.getItem(DRAFT_KEY)).toBe(null)
  })

  it('אחרי שליחה שנכשלה — הטקסט נשאר', async () => {
    const onSend = vi.fn(async () => ({ ok: false }))
    const { textarea, user } = setup({ onSend })
    await user.type(textarea, 'לא נשלח')
    await user.keyboard('{Enter}')
    await waitFor(() => expect(onSend).toHaveBeenCalled())
    expect(textarea).toHaveValue('לא נשלח')
  })

  it('משחזר טיוטה שמורה', () => {
    window.localStorage.setItem(DRAFT_KEY, 'מאתמול')
    const { textarea } = setup()
    expect(textarea).toHaveValue('מאתמול')
  })

  it('blockedReason — ההודעה מוצגת, השליחה חסומה וההקלדה מותרת', async () => {
    const { textarea, onSend, user } = setup({ blockedReason: 'רות מקבל/ת כרגע תשובה בשיחה הזו' })
    expect(screen.getByText('רות מקבל/ת כרגע תשובה בשיחה הזו')).toBeInTheDocument()
    await user.type(textarea, 'בינתיים')
    expect(textarea).toHaveValue('בינתיים')
    expect(sendButton()).toHaveAttribute('aria-disabled', 'true')
    await user.keyboard('{Enter}')
    await user.click(sendButton())
    expect(onSend).not.toHaveBeenCalled()
  })

  it('sending — השליחה חסומה', async () => {
    const { textarea, onSend, user } = setup({ sending: true })
    await user.type(textarea, 'x{Enter}')
    expect(onSend).not.toHaveBeenCalled()
  })

  it('בזמן תשובה — כפתור עצירה במקום שליחה, גם כשיש טקסט', async () => {
    const onStop = vi.fn()
    const { textarea, user } = setup({ running: true, onStop })
    await user.type(textarea, 'עוד שאלה')
    expect(screen.queryByRole('button', { name: 'שליחה' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'עצירת התשובה' }))
    expect(onStop).toHaveBeenCalledTimes(1)
  })

  it('stopping — כפתור העצירה מושבת', async () => {
    const onStop = vi.fn()
    const { user } = setup({ running: true, onStop, stopping: true })
    const stop = screen.getByRole('button', { name: 'עצירת התשובה' })
    expect(stop).toHaveAttribute('aria-disabled', 'true')
    await user.click(stop)
    expect(onStop).not.toHaveBeenCalled()
  })

  it('צירוף קובץ: תג עם התקדמות, שליחה חסומה עד סיום, ואז נשלח עם מזהה הקובץ', async () => {
    const { textarea, onSend, user } = setup()
    await user.upload(screen.getByTestId('composer-file-input'), pdf())
    expect(screen.getByText('דוח.pdf')).toBeInTheDocument()
    expect(MockXHR.instances).toHaveLength(1)
    expect(MockXHR.instances[0].url).toBe('/api/ai/attachments')
    expect(sendButton()).toHaveAttribute('aria-disabled', 'true')

    const attachment = { id: 'att1', filename: 'דוח.pdf', kind: 'pdf', size: 100, contentType: 'application/pdf' }
    act(() => MockXHR.instances[0].respond(201, { attachment }))
    expect(sendButton()).not.toHaveAttribute('aria-disabled')
    // קובץ בלי טקסט — מותר לשלוח
    fireEvent.keyDown(textarea, { key: 'Enter' })
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(onSend.mock.calls[0][0]).toMatchObject({ text: '', attachmentIds: ['att1'], attachments: [attachment] })
    await waitFor(() => expect(screen.queryByText('דוח.pdf')).not.toBeInTheDocument())
  })

  it('קובץ שנכשל חוסם שליחה עד שמסירים אותו', async () => {
    const { textarea, user } = setup()
    await user.type(textarea, 'עם קובץ')
    await user.upload(screen.getByTestId('composer-file-input'), pdf())
    act(() => MockXHR.instances[0].respond(400, { error: 'הקובץ פגום' }))
    expect(screen.getByText('הסירו את הקבצים שנכשלו כדי לשלוח')).toBeInTheDocument()
    expect(sendButton()).toHaveAttribute('aria-disabled', 'true')
    await user.click(screen.getByRole('button', { name: 'הסרת דוח.pdf' }))
    expect(sendButton()).not.toHaveAttribute('aria-disabled')
  })

  it('הדבקת קובץ מעלה אותו; הדבקת טקסט לא נתפסת', () => {
    const { textarea } = setup()
    const textPaste = fireEvent.paste(textarea, { clipboardData: { files: [], getData: () => 'טקסט' } })
    expect(textPaste).toBe(true)
    expect(MockXHR.instances).toHaveLength(0)

    const filePaste = fireEvent.paste(textarea, { clipboardData: { files: [new File([new Uint8Array(10)], 'image.png', { type: 'image/png' })] } })
    expect(filePaste).toBe(false)
    expect(MockXHR.instances).toHaveLength(1)
    expect(screen.getByText('image.png')).toBeInTheDocument()
  })

  it('גרירת קבצים: הדגשה, ושחרור מעלה', () => {
    const { textarea } = setup()
    const box = textarea.parentElement
    const files = [pdf('גרור.pdf')]
    fireEvent.dragEnter(box, { dataTransfer: { types: ['Files'], files } })
    expect(screen.getByText('שחררו כדי לצרף')).toBeInTheDocument()
    fireEvent.drop(box, { dataTransfer: { types: ['Files'], files } })
    expect(screen.queryByText('שחררו כדי לצרף')).not.toBeInTheDocument()
    expect(MockXHR.instances).toHaveLength(1)
    expect(screen.getByText('גרור.pdf')).toBeInTheDocument()
  })

  it('הודעה ארוכה מדי — שגיאה והשליחה חסומה', () => {
    const { textarea } = setup()
    fireEvent.change(textarea, { target: { value: 'א'.repeat(100_001) } })
    expect(screen.getByText(/ההודעה ארוכה מדי/)).toBeInTheDocument()
    expect(sendButton()).toHaveAttribute('aria-disabled', 'true')
  })

  it('aboveSlot מוצג מעל התיבה; focusKey מעביר פוקוס לשדה', () => {
    const { textarea, rerender, onSend } = setup({ aboveSlot: <p>הודעת מכסה</p>, focusKey: 1 })
    expect(screen.getByText('הודעת מכסה')).toBeInTheDocument()
    expect(textarea).not.toHaveFocus()
    rerender(<Composer draftKey={DRAFT_KEY} onSend={onSend} focusKey={2} />)
    expect(textarea).toHaveFocus()
  })
})
