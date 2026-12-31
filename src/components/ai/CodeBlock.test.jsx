// בלוק קוד: תווית שפה, אזור גלילה LTR עם שם נגיש, והעתקת הקוד המדויק (בלי ירידת השורה שבסוף).
import { afterEach, describe, expect, test, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import CodeBlock from './CodeBlock'

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')

afterEach(() => {
  if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard)
  else delete navigator.clipboard
})

describe('CodeBlock', () => {
  test('מציג את הקוד ואת תווית השפה; הגוף LTR, ממוקד ובעל שם', () => {
    render(<CodeBlock code={'const a = 1\n'} language="js" />)
    expect(screen.getByText('js')).toBeInTheDocument()
    const region = screen.getByRole('region', { name: 'בלוק קוד js' })
    expect(region.tagName).toBe('PRE')
    expect(region).toHaveAttribute('dir', 'ltr')
    expect(region).toHaveAttribute('tabindex', '0')
    expect(region.querySelector('code').textContent).toBe('const a = 1')
  })

  test('בלי שפה — התווית "קוד"', () => {
    render(<CodeBlock code="x" />)
    expect(screen.getByText('קוד')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'בלוק קוד' })).toBeInTheDocument()
  })

  test('העתקה — הקוד המדויק, בלי ירידת השורה שבסוף', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<CodeBlock code={'line 1\n  line 2\n'} language="py" />)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'העתקת הקוד' }))
    })
    expect(writeText).toHaveBeenCalledWith('line 1\n  line 2')
    expect(screen.getByRole('button', { name: 'הקוד הועתק' })).toBeInTheDocument()
  })
})
