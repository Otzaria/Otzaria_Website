import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('@/components/layout/OtzariaSoftwareHeader', () => ({ default: () => null }))
vi.mock('@/components/layout/OtzariaSoftwareFooter', () => ({ default: () => null }))

import SecurityPage, { metadata } from './page'
import { SIGNED_RELEASE } from '@/lib/securityKeys'

// הטביעות מועתקות מ-tool/signing/keys/keyring.json ב-Otzaria/otzaria; הטסט נועל אותן כדי ששינוי בדף לא יעבור בשקט.
const FINGERPRINTS = [
  '9C7D57DB621206A60481CEEEF94CEF2388BF47A1',
  'F0A72246DB3BB6AB52C0D79EE73AA44FC840EA32',
  '1EAA504101D7C5C0CD4C9502F7162D502065F888',
  'F4E770B7E3DC56D942708A4CAE9EB608FE4A5E86',
  'F7F66F87C62F815442F014C1A6A7D9E591E3B2D21831277F20A4C5C85FD72BDD',
  'AEEE1E6E0B20546A319E0B90EEBE1E1154DC6C15A4DB5557FF6CA6965DA6D65D',
  '3F8F3260622BCC744645700AD9A0E802BD0AB222E865D51310B82347D23774F3',
]

describe('דף האבטחה (/security)', () => {
  afterEach(() => { SIGNED_RELEASE.publishedTag = null })

  it('כתובת קנונית וכותרת h1 אחת', () => {
    expect(metadata.alternates.canonical).toBe('/security')
    render(<SecurityPage />)
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })

  it('כל טביעות האצבע המפורסמות מופיעות במלואן', () => {
    render(<SecurityPage />)
    const text = document.body.textContent
    for (const fp of FINGERPRINTS) expect(text).toContain(fp)
  })

  it('התעודה העצמאית מוצגת כלא-מהימנה אוטומטית, ואין טענה לגרסה חתומה שפורסמה', () => {
    render(<SecurityPage />)
    const text = document.body.textContent
    expect(text).toMatch(/אינה מהימנה אוטומטית/)
    expect(text).toMatch(/SmartScreen/)
    expect(text).toMatch(/Gatekeeper/)
    expect(text).toMatch(/עדיין לא פורסמה גרסה חתומה/)
    expect(text).toMatch(/otzaria\.1@gmail\.com/)
  })

  it('אחרי פרסום גרסה חתומה: "עדיין לא פורסמה" נעלם והתג מופיע (מתג יחיד ב-securityKeys.js)', () => {
    SIGNED_RELEASE.publishedTag = '9.9.9+812'
    render(<SecurityPage />)
    const text = document.body.textContent
    expect(text).not.toMatch(/עדיין לא פורסמה גרסה חתומה/)
    expect(text).not.toMatch(/no signed release has been published yet/)
    expect(text).toContain('9.9.9+812')
    expect(text).toContain('The first signed release is 9.9.9+812')
  })

  it('אין חומר סודי בדף', () => {
    render(<SecurityPage />)
    expect(document.body.textContent).not.toMatch(/PRIVATE KEY|secret\.asc|revocation-certificate/i)
  })
})
