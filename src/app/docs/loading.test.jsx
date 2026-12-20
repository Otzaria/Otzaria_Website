// מסך הטעינה של המדריכים: כותרת האתר נשארת על המסך בזמן המעבר בין מדריכים
import { expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('next/navigation', () => ({ usePathname: () => '/docs/getting-started' }))
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null, status: 'unauthenticated' }), signOut: vi.fn() }))
vi.mock('next/link', () => ({ default: ({ href, prefetch, children, ...rest }) => <a href={href} {...rest}>{children}</a> }))
vi.mock('next/image', () => ({ default: ({ alt }) => <span role="img" aria-label={alt} /> }))
vi.mock('@/lib/api-utils', () => ({ apiGet: vi.fn().mockResolvedValue({ success: true, count: 0 }) }))

import DocsLoading from './loading'

test('כותרת האתר ואזור החשבון מוצגים בזמן טעינת מדריך', () => {
  render(<DocsLoading />)
  expect(screen.getByRole('banner')).toBeInTheDocument()
  expect(screen.getAllByRole('link', { name: 'התחבר' }).length).toBeGreaterThan(0)
  expect(screen.getByRole('main')).toHaveAttribute('aria-busy', 'true')
})
