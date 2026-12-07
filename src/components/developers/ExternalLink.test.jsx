// קישור חיצוני באזור המפתחים: נפתח בלשונית חדשה עם רמז לקורא מסך, ומטרת המגע לפחות 24px גובה (WCAG 2.5.8) גם בשורת טקסט קטן.
import { describe, expect, test } from 'vitest'
import { render, screen } from '@testing-library/react'
import ExternalLink from './ExternalLink'

describe('ExternalLink', () => {
  test('נפתח בלשונית חדשה ובטוח (noopener noreferrer), עם רמז נגיש', () => {
    render(<ExternalLink href="https://github.com/Otzaria/otzaria/issues/1">לפתיחה</ExternalLink>)
    const link = screen.getByRole('link', { name: /לפתיחה/ })
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(link).toHaveTextContent('(נפתח בחלון חדש)')
  })

  test('גובה מינימלי של 24px (min-h-6) כדי לעמוד ב-WCAG 2.5.8', () => {
    render(<ExternalLink href="https://github.com/x">ב-GitHub</ExternalLink>)
    expect(screen.getByRole('link').className).toMatch(/(^|\s)min-h-6(\s|$)/)
  })
})
