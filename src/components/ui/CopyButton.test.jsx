// כפתור העתקה: Clipboard API, נפילה לתיבה נסתרת, משוב "הועתק" שחוזר אחרי 2 שניות, כישלון.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import CopyButton, { COPY_FEEDBACK_MS, copyText } from './CopyButton'

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
const originalExecCommand = document.execCommand

function setClipboard(value) {
  Object.defineProperty(navigator, 'clipboard', { value, configurable: true, writable: true })
}

/** לחיצה והמתנה להבטחת ההעתקה */
async function clickAndFlush(button) {
  await act(async () => {
    fireEvent.click(button)
  })
}

beforeEach(() => {
  document.execCommand = undefined
})

afterEach(() => {
  vi.useRealTimers()
  if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard)
  else delete navigator.clipboard
  document.execCommand = originalExecCommand
})

describe('CopyButton', () => {
  test('Clipboard API: מעתיק, מחליף לתווית "הועתק" ומכריז, וחוזר אחרי 2 שניות', async () => {
    vi.useFakeTimers()
    const writeText = vi.fn().mockResolvedValue(undefined)
    setClipboard({ writeText })
    const onCopied = vi.fn()
    render(<CopyButton text="שלום עולם" onCopied={onCopied} />)

    await clickAndFlush(screen.getByRole('button', { name: 'העתקה' }))
    expect(writeText).toHaveBeenCalledWith('שלום עולם')
    expect(onCopied).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'הועתק' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('הועתק')

    act(() => {
      vi.advanceTimersByTime(COPY_FEEDBACK_MS - 1)
    })
    expect(screen.getByRole('button', { name: 'הועתק' })).toBeInTheDocument()
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(screen.getByRole('button', { name: 'העתקה' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('')
  })

  test('text כפונקציה — נקראת בזמן הלחיצה', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    setClipboard({ writeText })
    let value = 'ישן'
    render(<CopyButton text={() => value} />)
    value = 'חדש'
    await clickAndFlush(screen.getByRole('button', { name: 'העתקה' }))
    expect(writeText).toHaveBeenCalledWith('חדש')
  })

  test('Clipboard API נדחה — נפילה ל-execCommand עם תיבה נסתרת שמוסרת', async () => {
    setClipboard({ writeText: vi.fn().mockRejectedValue(new Error('not allowed')) })
    let copiedValue = null
    document.execCommand = vi.fn((command) => {
      copiedValue = command === 'copy' ? document.querySelector('textarea')?.value : null
      return true
    })
    render(<CopyButton text="abc" />)
    await clickAndFlush(screen.getByRole('button', { name: 'העתקה' }))
    expect(document.execCommand).toHaveBeenCalledWith('copy')
    expect(copiedValue).toBe('abc')
    expect(document.querySelector('textarea')).toBeNull()
    expect(screen.getByRole('button', { name: 'הועתק' })).toBeInTheDocument()
  })

  test('בלי Clipboard API ובלי execCommand — "ההעתקה נכשלה"', async () => {
    setClipboard(undefined)
    const onCopied = vi.fn()
    render(<CopyButton text="abc" onCopied={onCopied} />)
    await clickAndFlush(screen.getByRole('button', { name: 'העתקה' }))
    expect(onCopied).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'ההעתקה נכשלה' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('ההעתקה נכשלה')
  })

  test('לא אייקון בלבד — התווית גלויה; תוויות מותאמות', async () => {
    setClipboard({ writeText: vi.fn().mockResolvedValue(undefined) })
    render(<CopyButton text="x" iconOnly={false} label="העתקת הקישור" copiedLabel="הקישור הועתק" />)
    const button = screen.getByRole('button', { name: 'העתקת הקישור' })
    expect(button).toHaveTextContent('העתקת הקישור')
    await clickAndFlush(button)
    expect(screen.getByRole('button', { name: 'הקישור הועתק' })).toHaveTextContent('הקישור הועתק')
  })

  test('הסרה לפני תום המשוב — הטיימר מנוקה בלי שגיאות', async () => {
    vi.useFakeTimers()
    setClipboard({ writeText: vi.fn().mockResolvedValue(undefined) })
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { unmount } = render(<CopyButton text="x" />)
    await clickAndFlush(screen.getByRole('button', { name: 'העתקה' }))
    unmount()
    act(() => {
      vi.advanceTimersByTime(COPY_FEEDBACK_MS * 2)
    })
    expect(vi.getTimerCount()).toBe(0)
    expect(errorSpy).not.toHaveBeenCalled()
    errorSpy.mockRestore()
  })
})

describe('copyText', () => {
  test('מחזיר true כשה-Clipboard API מצליח', async () => {
    setClipboard({ writeText: vi.fn().mockResolvedValue(undefined) })
    await expect(copyText('a')).resolves.toBe(true)
  })

  test('מחזיר false כשאין שום דרך להעתיק', async () => {
    setClipboard(undefined)
    await expect(copyText('a')).resolves.toBe(false)
  })
})
