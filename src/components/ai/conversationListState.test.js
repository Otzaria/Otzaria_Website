import { describe, expect, it } from 'vitest'
import { activeRunText, mergeConversations, requestErrorFrom, upsertListItem } from './conversationListState'

const c = (id, last, over = {}) => ({ id, lastMessageAt: `2026-12-${last}T10:00:00.000Z`, updatedAt: `2026-12-${last}T10:00:00.000Z`, messageCount: 2, ...over })

describe('mergeConversations', () => {
  it('ממזג לפי id וממיין לפי lastMessageAt יורד', () => {
    const out = mergeConversations([c('a', 10), c('b', 12)], [c('c', 11), c('a', 13, { title: 'חדש' })])
    expect(out.map((x) => x.id)).toEqual(['a', 'b', 'c'])
    expect(out[0].title).toBe('חדש')
  })
  it('לא דורס עדכון חדש בישן ושומר snippet', () => {
    const out = mergeConversations([c('a', 12, { title: 'חדש', snippet: 'קטע' })], [c('a', 10, { title: 'ישן' })])
    expect(out[0].title).toBe('חדש')
    const out2 = mergeConversations([c('a', 10, { snippet: 'קטע' })], [c('a', 12)])
    expect(out2[0].snippet).toBe('קטע')
  })
})

describe('upsertListItem', () => {
  it('שיחה ריקה לא נכנסת; קיימת מתעדכנת', () => {
    expect(upsertListItem([], c('a', 10, { messageCount: 0 }))).toEqual([])
    expect(upsertListItem([], c('a', 10)).map((x) => x.id)).toEqual(['a'])
    expect(upsertListItem([c('a', 10)], c('a', 11, { messageCount: 0, title: 'x' }))[0].title).toBe('x')
  })
  it('בזמן חיפוש לא מוסיפה שיחה חדשה', () => {
    expect(upsertListItem([], c('a', 10), { searching: true })).toEqual([])
  })
})

describe('requestErrorFrom', () => {
  it('busy עם שם — ניסוח ניטרלי', () => {
    const e = requestErrorFrom({ status: 409, data: { code: 'busy', holder: { userName: 'דנה' } } })
    expect(e.kind).toBe('busy')
    expect(e.text).toContain('לדנה')
  })
  it('quota / budget / not_configured / duplicate / already_decided / כללי', () => {
    expect(requestErrorFrom({ status: 429, data: { code: 'quota', quota: { message: 'נגמר' } } })).toMatchObject({ kind: 'quota', text: 'נגמר' })
    expect(requestErrorFrom({ status: 429, data: { code: 'budget' }, error: 'תקרה' })).toMatchObject({ kind: 'budget', text: 'תקרה' })
    expect(requestErrorFrom({ status: 503, data: { code: 'not_configured' } }).kind).toBe('not_configured')
    expect(requestErrorFrom({ status: 409, data: { code: 'duplicate' } }).kind).toBe('duplicate')
    expect(requestErrorFrom({ status: 409, data: { code: 'already_decided' } }).kind).toBe('already_decided')
    expect(requestErrorFrom({ status: 400, data: { error: 'x' }, error: 'x' })).toEqual({ kind: 'error', text: 'x' })
  })
})

describe('activeRunText', () => {
  it('רק לתשובה של מישהו אחר', () => {
    expect(activeRunText(null, 'דנה')).toBeNull()
    expect(activeRunText({ userName: 'דנה' }, 'דנה')).toBeNull()
    expect(activeRunText({ userName: 'יוסי' }, 'דנה')).toContain('ליוסי')
  })
})
