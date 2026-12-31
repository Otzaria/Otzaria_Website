// @vitest-environment node
/**
 * טסטים לכותרת האוטומטית (titles.js): DB בזיכרון במקום AiConversation/AiMessage, לקוח Anthropic מדומה
 * (messages.create), ו-recordUsage מדומה. prompts.js / models.js / history.js — אמיתיים.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import Anthropic from '@anthropic-ai/sdk'

const h = vi.hoisted(() => {
  const db = { conversations: [], messages: [], ops: [] }
  const clone = (v) => (v == null ? v : structuredClone(v))
  const matches = (doc, filter = {}) => Object.entries(filter).every(([k, v]) => String(doc[k]) === String(v))

  class Query {
    constructor(exec) {
      this.exec = exec
      this.sortSpec = null
      this.limitN = null
    }
    sort(spec) {
      this.sortSpec = spec
      return this
    }
    limit(n) {
      this.limitN = n
      return this
    }
    select() {
      return this
    }
    lean() {
      return this
    }
    then(onOk, onErr) {
      return Promise.resolve()
        .then(() => {
          let r = this.exec()
          if (Array.isArray(r)) {
            r = [...r]
            if (this.sortSpec) {
              const [[key, dir]] = Object.entries(this.sortSpec)
              r.sort((a, b) => (a[key] - b[key]) * dir)
            }
            if (this.limitN != null) r = r.slice(0, this.limitN)
          }
          return clone(r)
        })
        .then(onOk, onErr)
    }
  }

  const AiConversation = {
    findById: (id) => new Query(() => db.conversations.find((c) => String(c._id) === String(id)) || null),
    async updateOne(filter, update) {
      db.ops.push(['updateOne', clone(filter), clone(update)])
      const doc = db.conversations.find((c) => matches(c, filter))
      if (!doc) return { matchedCount: 0, modifiedCount: 0 }
      Object.assign(doc, clone(update.$set))
      return { matchedCount: 1, modifiedCount: 1 }
    },
  }
  const AiMessage = {
    find: (filter) => new Query(() => db.messages.filter((m) => matches(m, filter))),
  }
  return { db, AiConversation, AiMessage }
})

vi.mock('@/models/AiConversation', () => ({ default: h.AiConversation }))
vi.mock('@/models/AiMessage', () => ({ default: h.AiMessage }))
vi.mock('./usageStore.js', () => ({ recordUsage: vi.fn() }))

import { maybeGenerateTitle } from './titles.js'
import { recordUsage } from './usageStore.js'
import { TITLE_SYSTEM_PROMPT, titleRequestText } from './prompts.js'

const CONV = 'conv1'
const USER = { id: 'user1', name: 'ישראל' }
const HAIKU = 'claude-haiku-5-5'
const FIRST_USER_TEXT = 'איך מוסיפים ספר חדש לספרייה של אוצריא דרך ממשק הניהול באתר?'

const conv = () => h.db.conversations.find((c) => c._id === CONV)

function fakeClient(impl) {
  return { messages: { create: vi.fn(impl) } }
}

const titleResponse = (text, extra = {}) => ({
  id: 'msg_t',
  type: 'message',
  role: 'assistant',
  model: HAIKU,
  content: [{ type: 'text', text }],
  stop_reason: 'end_turn',
  usage: { input_tokens: 300, output_tokens: 10 },
  ...extra,
})

let errorSpy
beforeEach(() => {
  h.db.conversations.length = 0
  h.db.messages.length = 0
  h.db.ops.length = 0
  vi.clearAllMocks()
  recordUsage.mockResolvedValue(undefined)
  h.db.conversations.push({ _id: CONV, title: 'שיחה חדשה', titleSource: 'pending' })
  h.db.messages.push(
    { _id: 'm0', conversationId: CONV, seq: 0, kind: 'user', text: FIRST_USER_TEXT },
    { _id: 'm1', conversationId: CONV, seq: 1, kind: 'assistant', status: 'complete', content: [{ type: 'thinking', thinking: 'x', signature: 's' }, { type: 'text', text: 'אבדוק.' }], text: 'אבדוק.' },
    { _id: 'm2', conversationId: CONV, seq: 2, kind: 'tool_results', content: [] },
    { _id: 'm3', conversationId: CONV, seq: 3, kind: 'assistant', status: 'complete', content: [{ type: 'text', text: 'כדי להוסיף ספר' }, { type: 'tool_use', id: 't', name: 'x', input: {} }, { type: 'text', text: 'פותחים את מסך הספרים.' }], text: '' },
    { _id: 'm4', conversationId: CONV, seq: 4, kind: 'assistant', status: 'error', content: [{ type: 'text', text: 'שגיאה' }], text: 'שגיאה' },
    { _id: 'm5', conversationId: CONV, seq: 5, kind: 'user', text: 'ועוד שאלה' },
    { _id: 'other', conversationId: 'conv-other', seq: 9, kind: 'assistant', status: 'complete', content: [{ type: 'text', text: 'שיחה אחרת' }] }
  )
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('maybeGenerateTitle', () => {
  it('pending: קריאה ל-Haiku עם הפרמטרים הנכונים, כותרת מנוקה, עדכון מותנה ורישום צריכה', async () => {
    const client = fakeClient(async () => titleResponse('"הוספת ספר לאוצריא."\n'))

    const title = await maybeGenerateTitle({ conversationId: CONV, user: USER, client })

    expect(title).toBe('הוספת ספר לאוצריא')
    expect(client.messages.create).toHaveBeenCalledTimes(1)
    // ההודעה הראשונה של המשתמש, והתשובה המלאה האחרונה (לא הודעת שגיאה ולא משיחה אחרת)
    expect(client.messages.create).toHaveBeenCalledWith({
      model: HAIKU,
      max_tokens: 100,
      thinking: { type: 'disabled' },
      output_config: { effort: 'low' },
      system: TITLE_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: titleRequestText(FIRST_USER_TEXT, 'כדי להוסיף ספר\n\nפותחים את מסך הספרים.') }],
    })
    expect(conv()).toMatchObject({ title: 'הוספת ספר לאוצריא', titleSource: 'auto' })
    expect(h.db.ops).toEqual([['updateOne', { _id: CONV, titleSource: 'pending' }, { $set: { title: 'הוספת ספר לאוצריא', titleSource: 'auto' } }]])
    // Haiku 5.5: 300×0.1 + 10×0.5 = 35 למיליון
    expect(recordUsage).toHaveBeenCalledWith({
      user: USER,
      conversationId: CONV,
      model: HAIKU,
      purpose: 'title',
      usage: { inputTokens: 300, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 0 },
      costUsd: 0.000035,
    })
  })

  it.each(['manual', 'auto'])('titleSource=%s: אין קריאה למודל ואין עדכון', async (source) => {
    conv().titleSource = source
    conv().title = 'שם שנבחר'
    const client = fakeClient(async () => titleResponse('לא אמור'))
    expect(await maybeGenerateTitle({ conversationId: CONV, user: USER, client })).toBeNull()
    expect(client.messages.create).not.toHaveBeenCalled()
    expect(h.db.ops).toEqual([])
    expect(recordUsage).not.toHaveBeenCalled()
    expect(conv().title).toBe('שם שנבחר')
  })

  it('שיחה שלא קיימת: null בלי קריאה', async () => {
    const client = fakeClient(async () => titleResponse('x'))
    expect(await maybeGenerateTitle({ conversationId: 'missing', user: USER, client })).toBeNull()
    expect(client.messages.create).not.toHaveBeenCalled()
  })

  it('תשובה עם תוכן ללא טקסט מובנה — נופלים ל-text השמור', async () => {
    h.db.messages = h.db.messages.filter((m) => m._id !== 'm3')
    h.db.messages.find((m) => m._id === 'm1').content = null
    const client = fakeClient(async () => titleResponse('כותרת'))
    await maybeGenerateTitle({ conversationId: CONV, user: USER, client })
    expect(client.messages.create.mock.calls[0][0].messages[0].content).toBe(titleRequestText(FIRST_USER_TEXT, 'אבדוק.'))
  })

  it.each([
    ['שגיאת API', async () => {
      throw Anthropic.APIError.generate(529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, undefined, new Headers())
    }],
    ['סירוב', async () => titleResponse('לא', { stop_reason: 'refusal' })],
    ['כותרת ריקה אחרי ניקוי', async () => titleResponse('  "".  ')],
  ])('%s → הכותרת הזמנית מהודעת הפתיחה, titleSource auto', async (_label, impl) => {
    const client = fakeClient(impl)
    const title = await maybeGenerateTitle({ conversationId: CONV, user: USER, client })
    // fallbackTitle: עד 50 תווים, אחרת 49 + "…"
    const expected = `${FIRST_USER_TEXT.slice(0, 49)}…`
    expect(FIRST_USER_TEXT.length).toBeGreaterThan(50)
    expect(title).toBe(expected)
    expect(conv()).toMatchObject({ title: expected, titleSource: 'auto' })
  })

  it('שגיאת API: אין רישום צריכה, והשגיאה נרשמת ללוג', async () => {
    const client = fakeClient(async () => {
      throw Anthropic.APIError.generate(500, { type: 'error', error: { type: 'api_error', message: 'boom' } }, undefined, new Headers())
    })
    await maybeGenerateTitle({ conversationId: CONV, user: USER, client })
    expect(recordUsage).not.toHaveBeenCalled()
    expect(errorSpy).toHaveBeenCalledWith('[ai] title generation failed:', 500, expect.any(String))
  })

  it('סירוב: הצריכה עדיין נרשמת', async () => {
    const client = fakeClient(async () => titleResponse('לא', { stop_reason: 'refusal' }))
    await maybeGenerateTitle({ conversationId: CONV, user: USER, client })
    expect(recordUsage).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'title' }))
  })

  it('בלי הודעת משתמש — "שיחה חדשה" כשהקריאה נכשלת', async () => {
    h.db.messages = h.db.messages.filter((m) => m.kind !== 'user')
    const client = fakeClient(async () => {
      throw new Error('network')
    })
    expect(await maybeGenerateTitle({ conversationId: CONV, user: USER, client })).toBe('שיחה חדשה')
  })

  it('כותרת ארוכה ושורות מרובות — מקוצרת ל-80 תווים בשורה אחת', async () => {
    const long = `# ${'מילה '.repeat(30)}\nשורה שנייה`
    const client = fakeClient(async () => titleResponse(long))
    const title = await maybeGenerateTitle({ conversationId: CONV, user: USER, client })
    expect(title).not.toMatch(/[\r\n#]/)
    expect(title.length).toBeLessThanOrEqual(80)
    expect(conv().title).toBe(title)
  })

  it('שינוי שם ידני בזמן הקריאה למודל — לא נדרס, והפונקציה מחזירה null', async () => {
    const client = fakeClient(async () => {
      // משתמש שינה את השם בזמן שהמודל ניסח כותרת
      Object.assign(conv(), { title: 'שם ידני', titleSource: 'manual' })
      return titleResponse('כותרת אוטומטית')
    })
    expect(await maybeGenerateTitle({ conversationId: CONV, user: USER, client })).toBeNull()
    expect(conv()).toMatchObject({ title: 'שם ידני', titleSource: 'manual' })
  })

  it('רישום צריכה שנכשל לא מונע את הכותרת', async () => {
    recordUsage.mockRejectedValue(new Error('db down'))
    const client = fakeClient(async () => titleResponse('כותרת טובה'))
    expect(await maybeGenerateTitle({ conversationId: CONV, user: USER, client })).toBe('כותרת טובה')
    expect(conv().titleSource).toBe('auto')
  })

  it('המודל שענה בפועל נרשם בצריכה (res.model)', async () => {
    const client = fakeClient(async () => titleResponse('כותרת', { model: 'claude-haiku-5-5-20261101' }))
    await maybeGenerateTitle({ conversationId: CONV, user: USER, client })
    expect(recordUsage).toHaveBeenCalledWith(expect.objectContaining({ model: 'claude-haiku-5-5-20261101', costUsd: 0.000035 }))
  })
})
