// "הוחלף בתוסף אחר" במגירת התוסף: סימון מקישור/מזהה, הצגת הסימון וביטולו.
import { describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import PluginSuccessorSection from './PluginSuccessorSection'

const NEW_ID = '6b00280273254e78d661035e'

describe('PluginSuccessorSection', () => {
  test('בלי סימון — שליחת הקישור; הכפתור מושבת כשהשדה ריק; השדה מתנקה אחרי הצלחה', async () => {
    const onSave = vi.fn(async () => true)
    const plugin = { _id: 'p1', supersededBy: null }
    render(<PluginSuccessorSection plugin={plugin} busy={false} onSave={onSave} />)
    const submit = screen.getByRole('button', { name: /סמן כמוחלף/ })
    expect(submit).toBeDisabled()
    const input = screen.getByRole('textbox', { name: /התוסף החדש/ })
    await userEvent.type(input, ` https://otzaria.org/plugins/${NEW_ID} `)
    await userEvent.click(submit)
    expect(onSave).toHaveBeenCalledWith(plugin, `https://otzaria.org/plugins/${NEW_ID}`)
    expect(input).toHaveValue('')
  })

  test('כשל — השדה נשאר כמו שהוא', async () => {
    const onSave = vi.fn(async () => false)
    render(<PluginSuccessorSection plugin={{ _id: 'p1' }} busy={false} onSave={onSave} />)
    const input = screen.getByRole('textbox', { name: /התוסף החדש/ })
    await userEvent.type(input, 'abc')
    await userEvent.click(screen.getByRole('button', { name: /סמן כמוחלף/ }))
    expect(input).toHaveValue('abc')
  })

  test('מסומן — קישור למחליף וביטול הסימון (null)', async () => {
    const onSave = vi.fn(async () => true)
    const plugin = { _id: 'p1', supersededBy: NEW_ID }
    render(<PluginSuccessorSection plugin={plugin} busy={false} onSave={onSave} />)
    expect(screen.getByRole('link', { name: /פתח את התוסף החדש/ })).toHaveAttribute('href', `/plugins/${NEW_ID}`)
    expect(screen.queryByRole('textbox')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /בטל את הסימון/ }))
    expect(onSave).toHaveBeenCalledWith(plugin, null)
  })
})
