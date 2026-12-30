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

  test('ביציאה — משחזרת את הכותרת גם אם הדפדפן צמצם רווחים', () => {
    const { unmount } = render('שולחן  ערוך\nחלק א')
    expect(document.title).toBe('שולחן ערוך חלק א')
    unmount()
    expect(document.title).toBe('מהשרת')
  })

  test('ביציאה — משאירה תגית כותרת חדשה גם אם הטקסט שלה זהה', () => {
    const { unmount } = render('ברכות')
    const nextTitle = document.createElement('title')
    nextTitle.textContent = 'ברכות'
    document.head.querySelector('title').replaceWith(nextTitle)
    unmount()
    expect(document.title).toBe('ברכות')
  })
})
