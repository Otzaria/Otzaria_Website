import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import ModelPicker from './ModelPicker'

const MODELS = [
  { id: 'sonnet', label: 'Claude Sonnet', description: 'מהיר ומאוזן' },
  { id: 'opus', label: 'Claude Opus', description: 'למשימות מורכבות' },
]

describe('ModelPicker', () => {
  it('מציג את שם המודל הנבחר', () => {
    render(<ModelPicker value="opus" onChange={() => {}} models={MODELS} />)
    expect(screen.getByRole('button', { name: /מודל Claude Opus/ })).toBeInTheDocument()
  })

  it('ברשימה — שם ותיאור; בחירה קוראת ל-onChange', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<ModelPicker value="sonnet" onChange={onChange} models={MODELS} />)
    await user.click(screen.getByRole('button', { name: /מודל/ }))
    const options = within(screen.getByRole('listbox')).getAllByRole('option')
    expect(options).toHaveLength(2)
    expect(options[1]).toHaveTextContent('Claude Opus')
    expect(options[1]).toHaveTextContent('למשימות מורכבות')
    await user.click(options[1])
    expect(onChange).toHaveBeenCalledWith('opus')
  })

  it('בלי מודלים — לא מוצג', () => {
    const { container } = render(<ModelPicker value={null} onChange={() => {}} models={[]} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('מושבת', () => {
    render(<ModelPicker value="sonnet" onChange={() => {}} models={MODELS} disabled />)
    expect(screen.getByRole('button', { name: /מודל/ })).toBeDisabled()
  })
})
