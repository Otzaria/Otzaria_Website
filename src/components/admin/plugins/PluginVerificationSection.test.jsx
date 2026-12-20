// "מדור בחנות" במגירת התוסף: אימות / ביטול, ותיקון הצהרת התוכן התורני — כל לחיצה שולחת רק את השדה שלה.
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import PluginVerificationSection from './PluginVerificationSection'

const api = vi.hoisted(() => ({ loadVerificationTarget: vi.fn() }))
vi.mock('./pluginsApi', () => api)
const SHA = 'a'.repeat(64)
beforeEach(() => api.loadVerificationTarget.mockResolvedValue({ version: '2.0.0', sha256: SHA }))

describe('PluginVerificationSection', () => {
  test('תוסף שלא אומת: מציג גרסה ו-SHA-256, ו"אמת כתוסף" שולח אותם עם isVerified=true', async () => {
    const onSave = vi.fn()
    const plugin = { _id: 'p1', isVerified: false, aiTorahContent: false }
    render(<PluginVerificationSection plugin={plugin} busy={false} onSave={onSave} />)
    expect(screen.getByRole('heading', { name: 'מדור בחנות' })).toBeInTheDocument()
    expect(screen.getByText('הרחבות')).toBeInTheDocument()
    expect(await screen.findByText(SHA)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'אמת כתוסף' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'אמת כתוסף' }))
    expect(onSave).toHaveBeenCalledWith(plugin, { isVerified: true, expectedVersion: '2.0.0', expectedSha256: SHA })
  })

  test('השרת לא הצליח לחשב SHA (קובץ חסר) — אי אפשר לאמת', async () => {
    api.loadVerificationTarget.mockResolvedValue({ version: '2.0.0', sha256: null })
    render(<PluginVerificationSection plugin={{ _id: 'p1' }} busy={false} onSave={vi.fn()} />)
    expect(await screen.findByText(/לא זמינה/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'אמת כתוסף' })).toBeDisabled()
  })

  test('תוסף מאומת: מי ומתי, וביטול; המתג מתקן את ההצהרה', () => {
    const onSave = vi.fn()
    const plugin = { _id: 'p1', isVerified: true, verifiedAt: '2026-12-01T00:00:00Z', verifiedBy: { name: 'מנהל א' }, aiTorahContent: false }
    render(<PluginVerificationSection plugin={plugin} busy={false} onSave={onSave} />)
    expect(screen.getByText('תוספים')).toBeInTheDocument()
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
    expect(screen.getByRole('button', { name: 'אמת כתוסף' })).toBeDisabled()
    expect(screen.getByRole('switch')).toBeDisabled()
  })

  test('הקובץ הנוכחי לא אומת אבל גרסאות קודמות כן: מציג אותן ומאפשר לבטל את כולן', async () => {
    const onSave = vi.fn()
    const plugin = { _id: 'p1', isVerified: false, aiTorahContent: false, verifiedArtifacts: [{ version: '1.0.0', sha256: 'a' }] }
    render(<PluginVerificationSection plugin={plugin} busy={false} onSave={onSave} />)
    expect(screen.getByText(/הקובץ הנוכחי לא אומת/)).toHaveTextContent('1.0.0')
    fireEvent.click(screen.getByRole('button', { name: 'בטל את האימות של הגרסאות הקודמות' }))
    expect(onSave).toHaveBeenLastCalledWith(plugin, { isVerified: false })
    await waitFor(() => expect(screen.getByRole('button', { name: 'אמת כתוסף' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'אמת כתוסף' }))
    expect(onSave).toHaveBeenLastCalledWith(plugin, { isVerified: true, expectedVersion: '2.0.0', expectedSha256: SHA })
  })
})
