import { describe, expect, it } from 'vitest'
import { isNearBottom } from './stickToBottom'

describe('isNearBottom', () => {
  it('בתחתית ובתוך הסף', () => {
    expect(isNearBottom({ scrollTop: 900, scrollHeight: 1500, clientHeight: 600 })).toBe(true)
    expect(isNearBottom({ scrollTop: 830, scrollHeight: 1500, clientHeight: 600 })).toBe(true)
  })
  it('רחוק מהתחתית', () => {
    expect(isNearBottom({ scrollTop: 500, scrollHeight: 1500, clientHeight: 600 })).toBe(false)
    expect(isNearBottom({ scrollTop: 500, scrollHeight: 1500, clientHeight: 600 }, 400)).toBe(true)
  })
})
