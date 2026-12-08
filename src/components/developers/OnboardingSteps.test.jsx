// מסלול ההצטרפות: בלוק פקודות שגולל לרוחב (במסך צר) נגיש מהמקלדת — עם tabIndex ושם (axe scrollable-region-focusable).
import { describe, expect, test } from 'vitest'
import { render, screen } from '@testing-library/react'
import OnboardingSteps from './OnboardingSteps'
import onboarding from '@/data/developers/onboarding.json'

describe('OnboardingSteps', () => {
  test('מציאת משימה אינה תלויה בדף משימות מ-PR אחר', () => {
    render(<OnboardingSteps steps={onboarding.steps} />)
    const link = screen.getByRole('link', { name: /משימות פתוחות לתרומה/ })
    const href = new URL(link.getAttribute('href'))
    expect(href.origin).toBe('https://github.com')
    expect(href.searchParams.get('q')).toBe('is:open is:issue org:Otzaria no:assignee')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  test('כל בלוק פקודות ניתן להתמקדות מהמקלדת ויש לו שם נגיש', () => {
    const { container } = render(<OnboardingSteps steps={onboarding.steps} />)
    const blocks = [...container.querySelectorAll('pre')]
    expect(blocks.length).toBeGreaterThan(0)
    for (const pre of blocks) {
      expect(pre).toHaveAttribute('tabindex', '0')
      expect(pre.getAttribute('aria-label')).toMatch(/פקודות/)
    }
    expect(screen.getAllByRole('region', { name: /פקודות/ }).length).toBe(blocks.length)
  })
})
