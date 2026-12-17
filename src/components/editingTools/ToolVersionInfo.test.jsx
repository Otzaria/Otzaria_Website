import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import ToolVersionInfo from './ToolVersionInfo'
import { formatHebrewDate } from '@/lib/hebrewDate'

it('shows the version without the leading v, and the Hebrew release date', () => {
  const publishedAt = '2026-08-31T11:37:39Z'
  const { container } = render(<ToolVersionInfo info={{ version: 'v1.0.4', publishedAt }} />)
  expect(container.textContent).toContain('גרסה 1.0.4')
  expect(container.textContent).toContain(`יצאה ב־${formatHebrewDate(publishedAt)}`)
  expect(container.querySelector('time').getAttribute('dateTime')).toBe(publishedAt)
})

it('shows the version alone when there is no date', () => {
  const { container } = render(<ToolVersionInfo info={{ version: '37', publishedAt: null }} />)
  expect(container.textContent).toContain('גרסה 37')
  expect(container.textContent).not.toContain('יצאה')
})

it('renders nothing without version info', () => {
  expect(render(<ToolVersionInfo info={null} />).container.innerHTML).toBe('')
})

it('shows a loading line while loading', () => {
  render(<ToolVersionInfo loading />)
  expect(screen.getByText('טוען מידע על הגרסה...')).toBeTruthy()
})
