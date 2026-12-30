import { beforeEach, describe, expect, test } from 'vitest'
import { renderHook } from '@testing-library/react'
import useDocumentTitle from './useDocumentTitle'

const render = (title) => renderHook(({ value }) => useDocumentTitle(value), { initialProps: { value: title } })

describe('useDocumentTitle', () => {
  beforeEach(() => { document.title = 'מהשרת' })

  test('בלי ערך — הכותרת מהשרת נשארת, ומתעדכנת כשהנתון נטען', () => {
    const { rerender } = render(null)
    expect(document.title).toBe('מהשרת')
    rerender({ value: 'ברכות' })
    expect(document.title).toBe('ברכות')
    rerender({ value: 'שבת' })
    expect(document.title).toBe('שבת')
  })

  test('ביציאה — חוזרת הכותרת מהשרת', () => {
    const { rerender, unmount } = render('ברכות')
    rerender({ value: 'שבת' })
    unmount()
    expect(document.title).toBe('מהשרת')
  })

  test('ביציאה — לא דורסת כותרת שהעמוד הבא כבר כתב', () => {
    const { unmount } = render('ברכות')
    document.title = 'העמוד הבא'
    unmount()
    expect(document.title).toBe('העמוד הבא')
  })
})
