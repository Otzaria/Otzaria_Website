import { describe, expect, it } from 'vitest'
import { listTimeText, messageTimeText } from './timeFormat'

const now = Date.parse('2026-12-22T12:00:00.000Z') // 14:00 בירושלים

describe('timeFormat', () => {
  it('listTimeText — שעה היום, אחרת יום יחסי', () => {
    expect(listTimeText('2026-12-22T09:05:00.000Z', now)).toBe('11:05')
    expect(listTimeText('2026-12-21T09:05:00.000Z', now)).toBe('אתמול')
    expect(listTimeText(null, now)).toBe('')
  })
  it('messageTimeText — היום, אתמול עם שעה, ואחרת יחסי', () => {
    expect(messageTimeText('2026-12-22T09:05:00.000Z', now)).toBe('11:05')
    expect(messageTimeText('2026-12-21T07:30:00.000Z', now)).toBe('אתמול, 09:30')
    expect(messageTimeText('2026-12-18T07:30:00.000Z', now)).toBe('לפני 4 ימים')
    expect(messageTimeText('xx', now)).toBe('')
  })
})
