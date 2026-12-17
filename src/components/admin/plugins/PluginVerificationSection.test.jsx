// "מדור בחנות" במגירת התוסף: אימות / ביטול, ותיקון הצהרת התוכן התורני — כל לחיצה שולחת רק את השדה שלה.
import { describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import PluginVerificationSection from './PluginVerificationSection'

describe('PluginVerificationSection', () => {
  test('תוסף שלא אומת: "אמת כהרחבה לאוצריא" שולח isVerified=true', () => {
    const onSave = vi.fn()
    const plugin = { _id: 'p1', isVerified: false, aiTorahContent: false }
    render(<PluginVerificationSection plugin={plugin} busy={false} onSave={onSave} />)
    expect(screen.getByRole('heading', { name: 'מדור בחנות' })).toBeInTheDocument()
    expect(screen.getByText('תוספים עצמאיים')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'אמת כהרחבה לאוצריא' }))
    expect(onSave).toHaveBeenCalledWith(plugin, { isVerified: true })
  })

  test('תוסף מאומת: מי ומתי, וביטול; המתג מתקן את ההצהרה', () => {
    const onSave = vi.fn()
    const plugin = { _id: 'p1', isVerified: true, verifiedAt: '2026-12-01T00:00:00Z', verifiedBy: { name: 'מנהל א' }, aiTorahContent: false }
    render(<PluginVerificationSection plugin={plugin} busy={false} onSave={onSave} />)
    expect(screen.getByText('הרחבות לאוצריא')).toBeInTheDocument()
    expect(screen.getByText('מנהל א')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'בטל את האימות' }))
    expect(onSave).toHaveBeenLastCalledWith(plugin, { isVerified: false })
    const toggle = screen.getByRole('switch', { name: 'תוכן תורני שנכתב בבינה מלאכותית' })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(toggle)
    expect(onSave).toHaveBeenLastCalledWith(plugin, { aiTorahContent: true })
  })

  test('בזמן בקשה פתוחה — הפקדים מושבתים', () => {
    render(<PluginVerificationSection plugin={{ _id: 'p1' }} busy onSave={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'אמת כהרחבה לאוצריא' })).toBeDisabled()
    expect(screen.getByRole('switch')).toBeDisabled()
  })

  test('הקובץ הנוכחי לא אומת אבל גרסאות קודמות כן: מציג אותן ומאפשר לבטל את כולן', () => {
    const onSave = vi.fn()
    const plugin = { _id: 'p1', isVerified: false, aiTorahContent: false, verifiedArtifacts: [{ version: '1.0.0', sha256: 'a' }] }
    render(<PluginVerificationSection plugin={plugin} busy={false} onSave={onSave} />)
    expect(screen.getByText(/הקובץ הנוכחי לא אומת/)).toHaveTextContent('1.0.0')
    fireEvent.click(screen.getByRole('button', { name: 'בטל את האימות של הגרסאות הקודמות' }))
    expect(onSave).toHaveBeenLastCalledWith(plugin, { isVerified: false })
    fireEvent.click(screen.getByRole('button', { name: 'אמת כהרחבה לאוצריא' }))
    expect(onSave).toHaveBeenLastCalledWith(plugin, { isVerified: true })
  })
})
