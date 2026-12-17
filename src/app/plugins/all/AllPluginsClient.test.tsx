// דף "כל התוספים": הרשימה מסוננת לפי המדור הפעיל (?section=), והמדור נשמר בכתובת.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within, fireEvent } from '@testing-library/react'
import type { PluginCardData } from '@/components/plugins/types'

const replace = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace, push: vi.fn() }) }))
vi.mock('@/components/providers/DialogContext', () => ({ useDialog: () => ({ showAlert: vi.fn() }) }))
vi.mock('@/components/plugins/PluginSearchBox', () => ({ default: () => <input aria-label="חיפוש" /> }))

const { default: AllPluginsClient } = await import('./AllPluginsClient')

const plugin = (id: string, over: Partial<PluginCardData> = {}): PluginCardData => ({
  id, name: `תוסף ${id}`, shortDescription: '', version: '1.0.0', status: 'stable', image: '',
  updatedAt: '2026-01-01', downloadUrl: `/api/plugins/${id}/download`, supportsDirectInstall: false, tags: [],
  ...over
}) as PluginCardData

const PLUGINS = [plugin('v', { isVerified: true }), plugin('r', { aiTorahContent: true }), plugin('i')]
const names = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)

beforeEach(() => {
  replace.mockClear()
  window.history.replaceState(null, '', '/plugins/all')
})

describe('AllPluginsClient — מדורים', () => {
  it('ברירת המחדל: רק ההרחבות המאומתות, עם מונים בפקד', () => {
    render(<AllPluginsClient plugins={PLUGINS} />)
    expect(names()).toEqual(['תוסף v'])
    const radios = within(screen.getByRole('radiogroup', { name: 'מדורי החנות' })).getAllByRole('radio')
    expect(radios.map((r) => r.textContent)).toEqual(['הרחבות לאוצריא (1)', 'תוספים עצמאיים (2)'])
  })

  it('מעבר לעצמאיים: הרשימה, ההודעה הקבועה והמקרא מתחלפים; הכתובת נשמרת גם כשמסננים', () => {
    render(<AllPluginsClient plugins={PLUGINS} />)
    fireEvent.click(screen.getByRole('radio', { name: /תוספים עצמאיים/ }))
    expect(names()).toEqual(['תוסף r', 'תוסף i'])
    expect(window.location.search).toBe('?section=independent')
    expect(screen.getByText(/תוספים אלה אינם חלק מאוצריא/)).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'מקרא הסימנים' })).toHaveTextContent('תוכן תורני שנכתב בבינה מלאכותית ולא אומת')
    fireEvent.change(screen.getByRole('combobox', { name: /סטטוס|יציבות/ }), { target: { value: 'beta' } })
    expect(replace).toHaveBeenLastCalledWith(expect.stringContaining('section=independent'), { scroll: false })
  })

  it('כתובת עם ?section=independent פותחת ישר את המדור', () => {
    window.history.replaceState(null, '', '/plugins/all?section=independent')
    render(<AllPluginsClient plugins={PLUGINS} />)
    expect(names()).toEqual(['תוסף r', 'תוסף i'])
  })
})
