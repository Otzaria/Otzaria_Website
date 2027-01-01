import { describe, expect, test, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import DevhubTabs from './DevhubTabs'
import { devhubTabs } from '@/lib/devhub/sections'
vi.mock('next/navigation', () => ({ usePathname: () => '/library/developers/issues' }))

describe('DevhubTabs contextual navigation', () => {
  test('only daily work screens appear in the secondary row when viewing issues', () => {
    const tabs = devhubTabs({ role: 'developer' }, { actionsEnabled: true, takeEnabled: true, rulesEnabled: true, transferEnabled: true })
    render(<DevhubTabs tabs={tabs} />)
    const primary = screen.getByRole('navigation', { name: 'קטגוריות אזור המפתחים' })
    expect(within(primary).getAllByRole('link')).toHaveLength(5)
    const secondary = screen.getByRole('navigation', { name: 'מסכים: עבודה' })
    expect(within(secondary).getByRole('link', { name: 'כל האיסויים' })).toHaveAttribute('aria-current', 'page')
    expect(within(secondary).queryByRole('link', { name: 'תורי אחריות' })).toBeNull()
  })
})
