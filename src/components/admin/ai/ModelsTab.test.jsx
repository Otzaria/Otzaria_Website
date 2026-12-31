import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { resolveModels, EFFORT_LEVELS } from '@/lib/ai/models'
import ModelsTab from './ModelsTab'

const settings = (over = {}) => ({ models: resolveModels(undefined), defaultModel: 'claude-opus-5-5', effortLevels: EFFORT_LEVELS, ...over })
const card = (name) => screen.getAllByRole('listitem').find((li) => within(li).queryAllByText(name, { selector: 'bdi' }).length > 0)

describe('ModelsTab', () => {
  it('בלי שינוי — השמירה כבויה; כיבוי ברירת המחדל — אזהרה ואין שמירה', async () => {
    const onSave = vi.fn()
    const user = userEvent.setup()
    render(<ModelsTab settings={settings()} onSave={onSave} />)
    expect(screen.getByRole('button', { name: 'שמור שינויים' })).toBeDisabled()
    await user.click(within(card('Claude Opus 5.5')).getByRole('switch', { name: 'מופעל' }))
    expect(screen.getByText(/מודל ברירת המחדל \(Claude Opus 5\.5\) חייב להיות מופעל/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'שמור שינויים' }))
    expect(onSave).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('יש שדות שגויים')
  })

  it('החלפת ברירת מחדל ורמת מאמץ — נשלחת רשימה מלאה עם מחירים כמספרים', async () => {
    const onSave = vi.fn(async (patch) => ({ ...settings(), defaultModel: patch.defaultModel }))
    const user = userEvent.setup()
    render(<ModelsTab settings={settings()} onSave={onSave} />)
    const sonnet = card('Claude Sonnet 5.5')
    await user.click(within(sonnet).getByRole('radio', { name: 'מודל ברירת המחדל לשיחות חדשות' }))
    await user.selectOptions(within(sonnet).getByLabelText('רמת מאמץ (חשיבה)'), 'high')
    await user.click(screen.getByRole('button', { name: 'שמור שינויים' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    const patch = onSave.mock.calls[0][0]
    expect(patch.defaultModel).toBe('claude-sonnet-5-5')
    expect(patch.models).toHaveLength(resolveModels(undefined).length)
    expect(patch.models.find((m) => m.id === 'claude-sonnet-5-5')).toMatchObject({ effort: 'high', inputPrice: 2, outputPrice: 10 })
  })

  it('מודל כבוי — אי אפשר לבחור אותו כברירת מחדל', () => {
    render(<ModelsTab settings={settings()} onSave={vi.fn()} />)
    expect(within(card('Claude Fable 5.2')).getByRole('radio')).toBeDisabled()
  })

  it('הוספת מודל מותאם: שגיאה למזהה לא תקין, ואחרי תיקון נוסף לרשימה וניתן להסרה', async () => {
    const user = userEvent.setup()
    render(<ModelsTab settings={settings()} onSave={vi.fn()} />)
    await user.type(screen.getByLabelText('מזהה המודל'), 'gpt-5')
    await user.click(screen.getByRole('button', { name: 'הוסף לרשימה' }))
    expect(screen.getByText(/מזהה מתחיל ב-claude-/)).toBeInTheDocument()
    await user.clear(screen.getByLabelText('מזהה המודל'))
    await user.type(screen.getByLabelText('מזהה המודל'), 'claude-new-6')
    const form = screen.getByRole('heading', { name: 'הוספת מודל' }).closest('section')
    await user.type(within(form).getByLabelText('מחיר קלט'), '3')
    await user.type(within(form).getByLabelText('מחיר פלט'), '15')
    await user.click(screen.getByRole('button', { name: 'הוסף לרשימה' }))
    expect(card('claude-new-6')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'שמור שינויים' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: 'הסרת המודל claude-new-6' }))
    expect(card('claude-new-6')).toBeUndefined()
  })
})
