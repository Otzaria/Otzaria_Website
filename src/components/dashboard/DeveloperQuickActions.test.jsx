import { describe, expect, test } from 'vitest'
import { render, screen } from '@testing-library/react'
import DeveloperQuickActions from './DeveloperQuickActions'

describe('DeveloperQuickActions', () => {
  test.each(['user', 'admin_books', 'admin_ocr', null])('no developer links for %s', (role) => {
    const { container } = render(<DeveloperQuickActions user={role ? { role } : null} enabled />)
    expect(container).toBeEmptyDOMElement()
  })
  test.each(['developer', 'admin'])('authorized role %s sees quick links', (role) => {
    render(<DeveloperQuickActions user={{ role }} enabled />)
    expect(screen.getByRole('link', { name: 'מרכז העבודה' })).toHaveAttribute('href', '/library/developers/hub')
    expect(screen.getByRole('link', { name: 'קישור חשבון GitHub' })).toHaveAttribute('href', '/library/developers/account')
    expect(screen.getByRole('link', { name: 'דיווחי תוכנה' })).toHaveAttribute('href', '/library/admin/app-reports')
  })
  test('disabled hub leaves the existing reports shortcut only', () => {
    render(<DeveloperQuickActions user={{ roles: ['admin_ocr', 'developer'] }} enabled={false} />)
    expect(screen.getAllByRole('link')).toHaveLength(1)
    expect(screen.getByRole('link', { name: 'דיווחי תוכנה' })).toBeInTheDocument()
  })
})
