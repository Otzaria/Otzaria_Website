import { describe, it, expect } from 'vitest'
import { clampPercent, resetLabel, usageTone, formatUsd } from './usageFormat'

describe('clampPercent', () => {
  it('מגביל ומעגל', () => {
    expect(clampPercent(42.6)).toBe(43)
    expect(clampPercent(-5)).toBe(0)
    expect(clampPercent(250)).toBe(100)
  })
  it('לא מספר → 0', () => {
    expect(clampPercent(NaN)).toBe(0)
    expect(clampPercent(undefined)).toBe(0)
    expect(clampPercent('x')).toBe(0)
  })
})

describe('resetLabel', () => {
  it('מוסיף "מתאפס"', () => {
    expect(resetLabel({ resetText: 'בעוד שעה' })).toBe('מתאפס בעוד שעה')
  })
  it('ריק כשאין טקסט', () => {
    expect(resetLabel({ resetText: '' })).toBe('')
    expect(resetLabel({ resetText: null })).toBe('')
    expect(resetLabel(undefined)).toBe('')
  })
})

describe('usageTone', () => {
  it('גבולות', () => {
    expect(usageTone(0)).toBe('normal')
    expect(usageTone(79)).toBe('normal')
    expect(usageTone(80)).toBe('high')
    expect(usageTone(99)).toBe('high')
    expect(usageTone(100)).toBe('full')
    expect(usageTone(NaN)).toBe('normal')
  })
})

describe('formatUsd', () => {
  it('מעצב דולרים', () => {
    expect(formatUsd(1.25)).toBe('$1.25')
    expect(formatUsd(3)).toBe('$3.00')
  })
  it('null-safe', () => {
    expect(formatUsd(null)).toBe('')
    expect(formatUsd(undefined)).toBe('')
    expect(formatUsd(NaN)).toBe('')
  })
})
