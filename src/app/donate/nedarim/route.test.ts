// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { isProtectedPath } from '@/lib/protected-routes'
import { NEDARIM_WIDGET_SRC } from '@/lib/donationUrl'
import { GET } from './route'

describe('stable forum donation iframe URL', () => {
  it('temporarily redirects to the same current fund as the website widget', () => {
    const response = GET()
    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe(NEDARIM_WIDGET_SRC)
    expect(new URL(NEDARIM_WIDGET_SRC).searchParams.get('mosad')).toBe('7019807')
    expect(response.headers.get('cache-control')).toContain('no-store')
  })

  it('does not require login', () => {
    expect(isProtectedPath('/donate/nedarim')).toBe(false)
  })
})
