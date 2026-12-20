// מסך הטעינה של הספרייה: הכותרת נשארת על המסך בזמן מעבר בין לשוניות (לא נעלמת וחוזרת),
// חוץ מבעורכים במסך מלא ובמסכי ההתחברות, שאין בהם כותרת גם בדף עצמו.
import { describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

let pathname = '/library/books'
vi.mock('next/navigation', () => ({ usePathname: () => pathname }))
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null, status: 'unauthenticated' }), signOut: vi.fn() }))
vi.mock('next/link', () => ({ default: ({ href, prefetch, children, ...rest }) => <a href={href} {...rest}>{children}</a> }))
vi.mock('next/image', () => ({ default: ({ alt }) => <span role="img" aria-label={alt} /> }))
vi.mock('@/lib/api-utils', () => ({ apiGet: vi.fn().mockResolvedValue({ success: true, count: 0 }) }))

import LibraryLoading from './loading'

describe('LibraryLoading', () => {
  test.each(['/library/books', '/library/users', '/library/dashboard', '/library/admin/books'])('%s — כותרת הספרייה מוצגת עם מחוון הטעינה', path => {
    pathname = path
    render(<LibraryLoading />)
    expect(screen.getByRole('banner')).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'ניווט הספרייה' })).toBeInTheDocument()
    expect(screen.getByRole('main')).toHaveAttribute('aria-busy', 'true')
  })

  test.each(['/library/books/abc/3', '/library/auth/register', '/library/dicta-edit/64a0c0ffee'])('%s — בלי כותרת, כמו בדף עצמו', path => {
    pathname = path
    render(<LibraryLoading />)
    expect(screen.queryByRole('banner')).toBeNull()
    expect(screen.getByRole('main')).toHaveAttribute('aria-busy', 'true')
  })
})
