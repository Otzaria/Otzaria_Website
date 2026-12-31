import { describe, it, expect } from 'vitest'
import { resolveModels } from '@/lib/ai/models'
import { addCustomModel, draftErrors, removeCustomModel, sameDraft, toDraft, toPayload, updateModel } from './modelsDraft'

const base = () => toDraft(resolveModels(undefined), 'claude-opus-5-5')

describe('modelsDraft', () => {
  it('toDraft → toPayload: מחירים כמספרים, שם נחתך מרווחים', () => {
    const d = updateModel(base(), 'claude-opus-5-5', { label: ' Opus ', input: '3.5' })
    const p = toPayload(d)
    expect(p.defaultModel).toBe('claude-opus-5-5')
    expect(p.models.find((m) => m.id === 'claude-opus-5-5')).toMatchObject({ label: 'Opus', inputPrice: 3.5, outputPrice: 20 })
  })

  it('draftErrors: מחיר ריק/שגוי, אין מודל מופעל, ברירת מחדל כבויה', () => {
    expect(draftErrors(base())).toEqual({ byModel: {}, general: null })
    expect(draftErrors(updateModel(base(), 'claude-opus-5-5', { input: '' })).byModel['claude-opus-5-5'].input).toMatch(/מחיר/)
    expect(draftErrors(updateModel(base(), 'claude-opus-5-5', { output: 'abc' })).byModel['claude-opus-5-5'].output).toMatch(/מחיר/)
    expect(draftErrors(updateModel(base(), 'claude-opus-5-5', { enabled: false })).general).toMatch(/חייב להיות מופעל/)
    const allOff = base().models.reduce((d, m) => updateModel(d, m.id, { enabled: false }), base())
    expect(draftErrors(allOff).general).toMatch(/לפחות מודל מופעל/)
  })

  it('addCustomModel: מזהה תקין וייחודי, מחירים חובה', () => {
    expect(addCustomModel(base(), { id: 'gpt', label: '', input: '1', output: '2' }).errors.id).toMatch(/claude-/)
    expect(addCustomModel(base(), { id: 'claude-opus-5-5', label: '', input: '1', output: '2' }).errors.id).toMatch(/כבר ברשימה/)
    expect(addCustomModel(base(), { id: 'claude-new-6', label: '', input: '', output: '2' }).errors.input).toMatch(/חובה/)
    const r = addCustomModel(base(), { id: 'claude-new-6', label: '', input: '3', output: '15' })
    expect(r.errors).toBeNull()
    expect(r.draft.models.at(-1)).toMatchObject({ id: 'claude-new-6', label: 'claude-new-6', enabled: true, builtin: false })
  })

  it('removeCustomModel: רק מותאם, ולא ברירת המחדל', () => {
    const withCustom = addCustomModel(base(), { id: 'claude-new-6', label: '', input: '3', output: '15' }).draft
    expect(removeCustomModel(withCustom, 'claude-new-6').models.some((m) => m.id === 'claude-new-6')).toBe(false)
    expect(removeCustomModel(base(), 'claude-opus-5-5')).toEqual(base())
    const asDefault = { ...withCustom, defaultModel: 'claude-new-6' }
    expect(removeCustomModel(asDefault, 'claude-new-6')).toBe(asDefault)
  })

  it('sameDraft', () => {
    expect(sameDraft(base(), base())).toBe(true)
    expect(sameDraft(base(), updateModel(base(), 'claude-opus-5-5', { effort: 'high' }))).toBe(false)
  })
})
