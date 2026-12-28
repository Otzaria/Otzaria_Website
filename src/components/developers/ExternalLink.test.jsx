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

  test('גובה מינימלי של 24px בדיוק (min-h-[24px], לא יחידת rem שיוצאת 23px כשגודל הגופן קטן מ-16px) — WCAG 2.5.8', () => {
    render(<ExternalLink href="https://github.com/x">ב-GitHub</ExternalLink>)
    expect(screen.getByRole('link').className.split(/\s+/)).toContain('min-h-[24px]')
  })

  test('כותרת עם נתיב ארוך בלי רווחים נשברת ולא מרחיבה את הדף (ב-375px נוצרה גלילה לרוחב)', () => {
    render(<ExternalLink href="https://github.com/x">path/to/some/very/long/file_name_without_spaces_at_all.dart</ExternalLink>)
    const classes = screen.getByRole('link').className.split(/\s+/)
    expect(classes).toEqual(expect.arrayContaining(['max-w-full', '[overflow-wrap:anywhere]']))
  })
})
