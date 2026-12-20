import { describe, it, expect } from 'vitest'
import { clampPanelWidth, widthFromDrag, widthFromKey, parseStoredWidth } from './panelResizeLogic'

const bounds = { min: 140, max: 480 }

describe('clampPanelWidth', () => {
  it('מגביל לטווח ומעגל', () => {
    expect(clampPanelWidth(100, bounds)).toBe(140)
    expect(clampPanelWidth(900, bounds)).toBe(480)
    expect(clampPanelWidth(200.6, bounds)).toBe(201)
    expect(clampPanelWidth(NaN, bounds)).toBe(140)
  })
})

describe('widthFromDrag', () => {
  it('פאנל בצד שמאל: גרירה ימינה מרחיבה', () => {
    expect(widthFromDrag({ startWidth: 200, startX: 300, currentX: 350, growDirection: 1, ...bounds })).toBe(250)
    expect(widthFromDrag({ startWidth: 200, startX: 300, currentX: 280, growDirection: 1, ...bounds })).toBe(180)
  })

  it('פאנל בצד ימין: גרירה שמאלה מרחיבה', () => {
    expect(widthFromDrag({ startWidth: 200, startX: 300, currentX: 250, growDirection: -1, ...bounds })).toBe(250)
  })

  it('לא חורג מהטווח', () => {
    expect(widthFromDrag({ startWidth: 200, startX: 300, currentX: 0, growDirection: 1, ...bounds })).toBe(140)
    expect(widthFromDrag({ startWidth: 200, startX: 0, currentX: 1000, growDirection: 1, ...bounds })).toBe(480)
  })
})

describe('widthFromKey', () => {
  it('חיצים לפי כיוון הגדילה', () => {
    expect(widthFromKey({ width: 200, key: 'ArrowRight', growDirection: 1, ...bounds })).toBe(216)
    expect(widthFromKey({ width: 200, key: 'ArrowLeft', growDirection: 1, ...bounds })).toBe(184)
    expect(widthFromKey({ width: 200, key: 'ArrowRight', growDirection: -1, ...bounds })).toBe(184)
  })

  it('Home/End — קצות הטווח; מקש אחר — null', () => {
    expect(widthFromKey({ width: 200, key: 'Home', growDirection: 1, ...bounds })).toBe(140)
    expect(widthFromKey({ width: 200, key: 'End', growDirection: 1, ...bounds })).toBe(480)
    expect(widthFromKey({ width: 200, key: 'Enter', growDirection: 1, ...bounds })).toBeNull()
  })
})

describe('parseStoredWidth', () => {
  it('ערך תקין — מוגבל לטווח; חסר/לא תקין — fallback', () => {
    expect(parseStoredWidth('260', { ...bounds, fallback: 208 })).toBe(260)
    expect(parseStoredWidth('9999', { ...bounds, fallback: 208 })).toBe(480)
    expect(parseStoredWidth(null, { ...bounds, fallback: 208 })).toBe(208)
    expect(parseStoredWidth('abc', { ...bounds, fallback: 208 })).toBe(208)
  })
})
