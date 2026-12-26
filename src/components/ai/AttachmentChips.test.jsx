import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import AttachmentChips, { AttachmentList } from './AttachmentChips'

const item = (over = {}) => ({ localId: 'l1', name: 'דוח.pdf', size: 2048, kind: 'pdf', status: 'done', progress: 1, ...over })

describe('AttachmentChips', () => {
  it('לא מרנדר כלום בלי קבצים', () => {
    const { container } = render(<AttachmentChips items={[]} onRemove={() => {}} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('מציג שם, גודל ומסיר בלחיצה', async () => {
    const onRemove = vi.fn()
    render(<AttachmentChips items={[item()]} onRemove={onRemove} />)
    expect(screen.getByRole('list', { name: 'קבצים מצורפים' })).toBeInTheDocument()
    expect(screen.getByText('דוח.pdf')).toHaveAttribute('title', 'דוח.pdf')
    expect(screen.getByText('2 KB')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'הסרת דוח.pdf' }))
    expect(onRemove).toHaveBeenCalledWith('l1')
  })

  it('בזמן העלאה — פס התקדמות ואחוז', () => {
    render(<AttachmentChips items={[item({ status: 'uploading', progress: 0.42 })]} onRemove={() => {}} />)
    const bar = screen.getByRole('progressbar', { name: 'העלאת דוח.pdf' })
    expect(bar).toHaveAttribute('aria-valuenow', '42')
    expect(screen.getByText(/מעלה 42%/)).toBeInTheDocument()
  })

  it('שגיאה — ההודעה מוצגת ומוכרזת', () => {
    render(<AttachmentChips items={[item({ status: 'error', error: 'ההעלאה נכשלה' })]} onRemove={() => {}} />)
    expect(screen.getByRole('alert')).toHaveTextContent('ההעלאה נכשלה')
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  })
})

describe('AttachmentList', () => {
  it('קישורי הורדה בלשונית חדשה', () => {
    render(<AttachmentList attachments={[{ id: 'a b', filename: 'notes.md', kind: 'text', size: 340 * 1024 }]} />)
    const link = screen.getByRole('link', { name: /notes\.md/ })
    expect(link).toHaveAttribute('href', '/api/ai/attachments/a%20b')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(link).toHaveTextContent('340 KB')
  })

  it('לא מרנדר כלום בלי קבצים', () => {
    const { container } = render(<AttachmentList attachments={[]} />)
    expect(container).toBeEmptyDOMElement()
  })
})
