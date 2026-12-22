import { describe, expect, it } from 'vitest'
import {
  addTool,
  applyDelta,
  applyNotice,
  applySnapshot,
  applyTitle,
  clearLive,
  emptyThread,
  forksAt,
  hasActiveRun,
  isOlder,
  latestUpdatedAt,
  retryableMessage,
  toolResultsById,
  upsertConversation,
  upsertMessage,
  visibleMessages,
} from './threadState'

const T = (s) => `2026-12-22T10:00:${String(s).padStart(2, '0')}.000Z`
const assistant = (over = {}) => ({ id: 'a1', seq: 2, kind: 'assistant', status: 'streaming', text: '', thinking: '', tools: [], actions: [], updatedAt: T(1), ...over })

describe('isOlder', () => {
  it('משווה זמנים תקינים בלבד', () => {
    expect(isOlder(T(1), T(2))).toBe(true)
    expect(isOlder(T(2), T(2))).toBe(false)
    expect(isOlder(null, T(2))).toBe(false)
    expect(isOlder(T(1), null)).toBe(false)
  })
})

describe('upsertMessage', () => {
  it('מוסיף וממיין לפי seq', () => {
    let s = emptyThread()
    s = upsertMessage(s, { id: 'b', seq: 3, kind: 'user', updatedAt: T(1) })
    s = upsertMessage(s, { id: 'a', seq: 1, kind: 'user', updatedAt: T(1) })
    expect(s.messages.map((m) => m.id)).toEqual(['a', 'b'])
  })

  it('לא דורס מצב חדש בצילום ישן', () => {
    let s = upsertMessage(emptyThread(), assistant({ status: 'complete', text: 'סופי', updatedAt: T(5) }))
    const before = s
    s = upsertMessage(s, assistant({ text: 'חלקי', updatedAt: T(3) }))
    expect(s).toBe(before)
    expect(s.messages[0].text).toBe('סופי')
  })

  it('צילום DB של הודעה חיה בזרם ה-POST נזנח (בלי כפילות טקסט)', () => {
    let s = upsertMessage(emptyThread(), assistant(), { live: true })
    s = applyDelta(s, 'a1', 'text', 'abc')
    s = upsertMessage(s, assistant({ text: 'abcdef', updatedAt: T(4) }))
    s = applyDelta(s, 'a1', 'text', 'def')
    expect(s.messages[0].text).toBe('abcdef')
  })

  it('מצב סופי מכל מקור מחליף ומוציא מ-liveIds; קטע מאוחר אחריו לא מוסיף', () => {
    let s = upsertMessage(emptyThread(), assistant(), { live: true })
    s = applyDelta(s, 'a1', 'text', 'ab')
    s = upsertMessage(s, assistant({ status: 'complete', text: 'abc', updatedAt: T(6) }))
    expect(s.liveIds).toEqual([])
    s = applyDelta(s, 'a1', 'text', 'c')
    expect(s.messages[0].text).toBe('abc')
    expect(s.messages[0].status).toBe('complete')
  })

  it('צילום DB שהגיע לפני ה-message הראשון של זרם ה-POST — הזרם קובע את הבסיס (בלי כפילות)', () => {
    let s = upsertMessage(emptyThread(), assistant({ text: 'abc', updatedAt: T(3) }))
    s = upsertMessage(s, assistant({ text: '', updatedAt: T(3) }), { live: true })
    s = applyDelta(s, 'a1', 'text', 'abc')
    expect(s.messages[0].text).toBe('abc')
  })

  it('הודעה בכתיבה שאינה חיה כאן — צילום לא מקצר טקסט ארוך יותר', () => {
    let s = upsertMessage(emptyThread(), assistant({ text: 'abcdef', updatedAt: T(4) }))
    s = upsertMessage(s, assistant({ text: 'abc', updatedAt: T(4) }))
    expect(s.messages[0].text).toBe('abcdef')
    s = upsertMessage(s, assistant({ text: 'abcdefgh', updatedAt: T(5) }))
    expect(s.messages[0].text).toBe('abcdefgh')
  })

  it('איחוד כלים בזמן כתיבה', () => {
    let s = upsertMessage(emptyThread(), assistant({ tools: [{ id: 't1' }], updatedAt: T(2) }))
    s = upsertMessage(s, assistant({ tools: [{ id: 't2' }], updatedAt: T(3) }))
    expect(s.messages[0].tools.map((t) => t.id).sort()).toEqual(['t1', 't2'])
  })

  it('הודעת המשתמש האמיתית מסירה את ההודעה האופטימית', () => {
    let s = { ...emptyThread(), pendingUser: { id: 'local-1', kind: 'user', text: 'שלום ', userName: 'דנה' } }
    s = upsertMessage(s, { id: 'u1', seq: 1, kind: 'user', text: 'שלום', userName: 'דנה', updatedAt: T(1) })
    expect(s.pendingUser).toBeNull()
  })

  it('הודעה של משתמש אחר לא מסירה את ההודעה האופטימית', () => {
    let s = { ...emptyThread(), pendingUser: { id: 'local-1', kind: 'user', text: 'שלום', userName: 'דנה' } }
    s = upsertMessage(s, { id: 'u1', seq: 1, kind: 'user', text: 'שלום', userName: 'יוסי', updatedAt: T(1) })
    expect(s.pendingUser).not.toBeNull()
  })

  it('מתעלם מקלט בלי id', () => {
    const s = emptyThread()
    expect(upsertMessage(s, null)).toBe(s)
    expect(upsertMessage(s, { kind: 'user' })).toBe(s)
  })
})

describe('applyDelta / addTool / applyNotice', () => {
  it('קטע לפני ההודעה יוצר שלד בסוף, וההודעה המלאה משתלבת בו', () => {
    let s = upsertMessage(emptyThread(), { id: 'u1', seq: 1, kind: 'user', text: 'x', updatedAt: T(1) })
    s = applyDelta(s, 'a1', 'text', 'שלום')
    expect(s.messages.map((m) => m.id)).toEqual(['u1', 'a1'])
    expect(s.liveIds).toEqual(['a1'])
    s = upsertMessage(s, assistant({ text: '', updatedAt: T(2) }), { live: true })
    expect(s.messages[1].text).toBe('שלום')
    expect(s.messages[1].seq).toBe(2)
  })

  it('חשיבה מצטרפת לשדה thinking', () => {
    let s = upsertMessage(emptyThread(), assistant(), { live: true })
    s = applyDelta(s, 'a1', 'thinking', 'א')
    s = applyDelta(s, 'a1', 'thinking', 'ב')
    expect(s.messages[0].thinking).toBe('אב')
  })

  it('כלי לא נוסף פעמיים', () => {
    let s = upsertMessage(emptyThread(), assistant(), { live: true })
    s = addTool(s, 'a1', { id: 't1', label: 'x' })
    const once = s
    s = addTool(s, 'a1', { id: 't1', label: 'x' })
    expect(s).toBe(once)
    expect(s.messages[0].tools).toHaveLength(1)
  })

  it('הודעות fallback ו-compaction', () => {
    let s = upsertMessage(emptyThread(), assistant(), { live: true })
    s = applyNotice(s, 'a1', 'fallback')
    s = applyNotice(s, 'a1', 'compaction')
    expect(s.messages[0]).toMatchObject({ fallback: true, compacted: true })
    expect(applyNotice(s, 'a1', 'other')).toBe(s)
  })

  it('clearLive', () => {
    const s = upsertMessage(emptyThread(), assistant(), { live: true })
    expect(clearLive(s).liveIds).toEqual([])
    const empty = emptyThread()
    expect(clearLive(empty)).toBe(empty)
  })
})

describe('שיחה', () => {
  const conv = { id: 'c1', title: 'שיחה חדשה', titleSource: 'pending', updatedAt: T(2) }
  it('upsertConversation לא דורס בישן', () => {
    let s = upsertConversation(emptyThread(), conv)
    s = upsertConversation(s, { ...conv, title: 'ישן', updatedAt: T(1) })
    expect(s.conversation.title).toBe('שיחה חדשה')
    s = upsertConversation(s, { ...conv, title: 'חדש', updatedAt: T(3) })
    expect(s.conversation.title).toBe('חדש')
  })
  it('applyTitle — כותרת אוטומטית; שם ידני נשאר ידני', () => {
    let s = applyTitle(upsertConversation(emptyThread(), conv), 'כותרת')
    expect(s.conversation).toMatchObject({ title: 'כותרת', titleSource: 'auto' })
    s = applyTitle(upsertConversation(emptyThread(), { ...conv, titleSource: 'manual' }), 'x')
    expect(s.conversation.titleSource).toBe('manual')
  })
  it('applySnapshot משלב בלי למחוק טקסט חי', () => {
    let s = upsertMessage(emptyThread(), assistant(), { live: true })
    s = applyDelta(s, 'a1', 'text', 'חי')
    s = applySnapshot(s, { conversation: conv, messages: [assistant({ text: '', updatedAt: T(3) })], forks: [{ id: 'f1', forkedFromMessageId: 'a1' }] })
    expect(s.messages[0].text).toBe('חי')
    expect(s.forks).toHaveLength(1)
    expect(s.conversation.id).toBe('c1')
  })
})

describe('עזרים', () => {
  it('latestUpdatedAt מתעלם משלד בלי זמן', () => {
    let s = upsertMessage(emptyThread(), { id: 'u1', seq: 1, kind: 'user', updatedAt: T(7) })
    s = upsertMessage(s, { id: 'u2', seq: 2, kind: 'user', updatedAt: T(3) })
    s = applyDelta(s, 'a9', 'text', 'x')
    expect(latestUpdatedAt(s)).toBe(T(7))
    expect(latestUpdatedAt(emptyThread())).toBeNull()
  })
  it('toolResultsById ו-visibleMessages', () => {
    const msgs = [
      { id: 'u', kind: 'user' },
      { id: 'a', kind: 'assistant' },
      { id: 'r', kind: 'tool_results', results: [{ toolUseId: 't1', isError: true, preview: 'x' }] },
    ]
    expect(toolResultsById(msgs).get('t1')).toMatchObject({ isError: true })
    expect(visibleMessages(msgs).map((m) => m.id)).toEqual(['u', 'a'])
  })
  it('hasActiveRun ו-retryableMessage', () => {
    let s = upsertMessage(emptyThread(), assistant({ status: 'error', updatedAt: T(1) }))
    expect(hasActiveRun(s)).toBe(false)
    expect(retryableMessage(s)?.id).toBe('a1')
    s = upsertConversation(s, { id: 'c', activeRun: { userName: 'x' }, updatedAt: T(2) })
    expect(hasActiveRun(s)).toBe(true)
    expect(retryableMessage(s)).toBeNull()
    const ok = upsertMessage(emptyThread(), assistant({ status: 'complete' }))
    expect(retryableMessage(ok)).toBeNull()
  })
  it('forksAt', () => {
    expect(forksAt([{ id: 'f', forkedFromMessageId: 'm1' }, { id: 'g', forkedFromMessageId: null }], 'm1').map((f) => f.id)).toEqual(['f'])
  })
})
