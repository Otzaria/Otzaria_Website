// @vitest-environment node
/**
 * טסטים ללולאת הסוכן (agent.js) מול SDK מדומה ו-DB בזיכרון.
 *
 * - AiConversation / AiMessage — מנוע זעיר בזיכרון (סינון בשוויון, $set/$inc, find/sort/limit/lean),
 *   כך ש-conversationService.js, history.js, models.js, prompts.js ו-toolDisplay.js רצים כמו שהם.
 * - הלקוח של Anthropic — beta.messages.stream() מחזיר זרם מדומה שמזרים אירועים גולמיים לפי תסריט, מתחזק
 *   currentMessage כמו BetaMessageStream (כולל מאגר JSON לא-ספיר בכלי), ו-abort() גורם לאיטרציה לזרוק
 *   APIUserAbortError האמיתי. שגיאות ה-API נבנות ב-APIError.generate — בדיוק כמו שה-SDK בונה אותן.
 * - settings / runLock / usageStore / githubApi / githubTools / runRegistry / titles — מדומים (vi.fn).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import Anthropic from '@anthropic-ai/sdk'

const h = vi.hoisted(() => {
  const db = { conversations: [], messages: [], ops: [] }
  let nextId = 0
  const newId = () => `oid${String(++nextId).padStart(6, '0')}`
  const clone = (v) => (v == null ? v : structuredClone(v))
  const get = (doc, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), doc)
  const matches = (doc, filter = {}) =>
    Object.entries(filter).every(([k, v]) => {
      const actual = get(doc, k)
      if (v === null) return actual == null
      return String(actual) === String(v)
    })
  const setPath = (doc, path, value) => {
    const keys = path.split('.')
    let o = doc
    for (const k of keys.slice(0, -1)) {
      if (o[k] == null || typeof o[k] !== 'object') o[k] = {}
      o = o[k]
    }
    o[keys[keys.length - 1]] = value
  }
  const applyUpdate = (doc, update) => {
    for (const [k, v] of Object.entries(update.$set || {})) setPath(doc, k, clone(v))
    for (const [k, v] of Object.entries(update.$inc || {})) setPath(doc, k, (get(doc, k) || 0) + v)
    doc.updatedAt = new Date()
  }

  /** שאילתה שרשרתית (sort/limit/select/lean) שמתבצעת רק כשממתינים לה, ומחזירה עותק */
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
    run() {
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
    }
    then(onOk, onErr) {
      return Promise.resolve()
        .then(() => this.run())
        .then(onOk, onErr)
    }
  }

  const messageDefaults = () => ({ text: '', content: null, model: null, status: 'complete', stopReason: null, error: null, runId: null })

  function makeModel(collection, defaults = () => ({})) {
    const list = () => db[collection]
    const findOne = (filter) => list().find((d) => matches(d, filter)) || null
    return {
      async create(fields) {
        db.ops.push([collection, 'create', clone(fields)])
        const now = new Date()
        const doc = { _id: newId(), ...defaults(), ...clone(fields), createdAt: now, updatedAt: now }
        list().push(doc)
        const snap = clone(doc)
        return { ...clone(snap), toObject: () => clone(snap) }
      },
      find(filter) {
        return new Query(() => list().filter((d) => matches(d, filter)))
      },
      findById(id) {
        return new Query(() => list().find((d) => String(d._id) === String(id)) || null)
      },
      findOne(filter) {
        return new Query(() => findOne(filter))
      },
      findOneAndUpdate(filter, update, opts = {}) {
        return new Query(() => {
          db.ops.push([collection, 'findOneAndUpdate', clone(filter), clone(update)])
          const doc = findOne(filter)
          if (!doc) return null
          const before = clone(doc)
          applyUpdate(doc, update)
          return opts.returnDocument === 'before' ? before : doc
        })
      },
      async updateOne(filter, update) {
        db.ops.push([collection, 'updateOne', clone(filter), clone(update)])
        const doc = findOne(filter)
        if (!doc) return { matchedCount: 0, modifiedCount: 0 }
        applyUpdate(doc, update)
        return { matchedCount: 1, modifiedCount: 1 }
      },
      async updateMany(filter, update) {
        db.ops.push([collection, 'updateMany', clone(filter), clone(update)])
        const docs = list().filter((d) => matches(d, filter))
        for (const d of docs) applyUpdate(d, update)
        return { matchedCount: docs.length, modifiedCount: docs.length }
      },
    }
  }

  const reset = () => {
    db.conversations.length = 0
    db.messages.length = 0
    db.ops.length = 0
  }

  return {
    db,
    reset,
    Query,
    AiConversation: makeModel('conversations'),
    AiMessage: makeModel('messages', messageDefaults),
  }
})

vi.mock('@/models/AiConversation', () => ({ default: h.AiConversation }))
vi.mock('@/models/AiMessage', () => ({ default: h.AiMessage }))
vi.mock('@/models/AiAttachment', () => ({ default: { find: () => new h.Query(() => []) } }))
vi.mock('@/models/AiSettings', () => ({ default: {} }))
vi.mock('@/lib/db', () => ({ default: vi.fn() }))
vi.mock('@/lib/gridfs-service', () => ({ getFileFromGridFS: vi.fn() }))
vi.mock('./settings.js', async (importOriginal) => ({ ...(await importOriginal()), getAiSettings: vi.fn(), getAnthropicClient: vi.fn() }))
vi.mock('./runLock.js', () => ({ heartbeat: vi.fn(), releaseRun: vi.fn(), acquireRun: vi.fn(), requestStop: vi.fn() }))
vi.mock('./usageStore.js', () => ({ getUserQuota: vi.fn(), getMonthlySpend: vi.fn(), recordUsage: vi.fn(), touchUserWindows: vi.fn() }))
vi.mock('./githubApi.js', () => ({
  githubConfigured: vi.fn(),
  accessibleRepos: vi.fn(),
  gh: vi.fn(),
  GithubError: class GithubError extends Error {},
  listOrgRepos: vi.fn(),
  resolveRepo: vi.fn(),
  repoPath: (name) => `/repos/Otzaria/${name}`,
  encodePath: (p) => p,
}))
vi.mock('./githubTools.js', async (importOriginal) => ({ ...(await importOriginal()), runReadTool: vi.fn(), prepareWriteAction: vi.fn() }))
vi.mock('./runRegistry.js', () => ({ publish: vi.fn(), runEmitter: vi.fn() }))
vi.mock('./titles.js', () => ({ maybeGenerateTitle: vi.fn() }))

import { runAgentTurn, friendlyError } from './agent.js'
import { getAiSettings, getAnthropicClient } from './settings.js'
import { heartbeat, releaseRun } from './runLock.js'
import { getUserQuota, getMonthlySpend, recordUsage } from './usageStore.js'
import { githubConfigured, accessibleRepos } from './githubApi.js'
import { runReadTool, prepareWriteAction, githubToolDefinitions } from './githubTools.js'
import { publish } from './runRegistry.js'
import { maybeGenerateTitle } from './titles.js'
import { BUILTIN_MODELS } from './models.js'
import { buildSystemPrompt, todayHebrew } from './prompts.js'
import AiAttachment from '@/models/AiAttachment'
import { getFileFromGridFS } from '@/lib/gridfs-service'

const CONV = 'conv1'
const RUN = 'run1'
const USER = { id: 'user1', name: 'ישראל' }
const OPUS = 'claude-opus-5-5'
const SONNET = 'claude-sonnet-5-5'
const HAIKU = 'claude-haiku-5-5'
const INTERNAL_ERROR = 'אירעה שגיאה פנימית בהרצת הסוכן. אפשר לנסות שוב.'

// ===== זרם ולקוח מדומים =====

function deferred() {
  let resolve
  const promise = new Promise((r) => {
    resolve = r
  })
  return { promise, resolve }
}

const tracksInput = (b) => b.type === 'tool_use' || b.type === 'server_tool_use'

/**
 * זרם מדומה: מזרים את צעדי התסריט. צעד = אירוע גולמי של ה-API, או צעד בקרה:
 * { reached: deferred } — מסמן שהזרם הגיע לנקודה; { wait: Promise } — ממתין (או עד abort); { throw: err } — שגיאה באמצע.
 */
class FakeStream {
  constructor(steps, params) {
    this.steps = steps
    this.params = params
    this.currentMessage = undefined
    this.aborted = false
    this.ended = false
    this.abortSignal = deferred()
  }

  abort() {
    this.aborted = true
    this.abortSignal.resolve()
  }

  async *[Symbol.asyncIterator]() {
    for (const step of this.steps) {
      if (this.aborted) throw new Anthropic.APIUserAbortError()
      if (step.reached) {
        step.reached.resolve()
        continue
      }
      if (step.wait) {
        await Promise.race([step.wait, this.abortSignal.promise])
        continue
      }
      if (step.throw) throw step.throw
      this.apply(step)
      yield step
    }
    if (this.aborted) throw new Anthropic.APIUserAbortError()
    this.ended = true
  }

  async finalMessage() {
    if (!this.ended) throw new Error('finalMessage before the stream ended')
    return this.currentMessage
  }

  /** צבירה כמו ב-BetaMessageStream (accumulateMessage) */
  apply(e) {
    if (e.type === 'message_start') {
      this.currentMessage = structuredClone(e.message)
      return
    }
    const m = this.currentMessage
    if (e.type === 'content_block_start') {
      const b = structuredClone(e.content_block)
      // ה-SDK שומר את מחרוזת ה-JSON החלקית בשדה לא-ספיר — agent.js צריך לשמור תוכן "נקי"
      if (tracksInput(b)) Object.defineProperty(b, '__json_buf', { value: '', enumerable: false, writable: true })
      m.content.push(b)
      if (b.type === 'fallback') m.model = b.to.model
    } else if (e.type === 'content_block_delta') {
      const b = m.content[e.index]
      const d = e.delta
      if (d.type === 'text_delta') b.text = (b.text || '') + d.text
      else if (d.type === 'thinking_delta') b.thinking = (b.thinking || '') + d.thinking
      else if (d.type === 'signature_delta') b.signature = d.signature
      else if (d.type === 'input_json_delta') {
        b.__json_buf += d.partial_json
        try {
          b.input = JSON.parse(b.__json_buf)
        } catch {
          // JSON חלקי — הקלט יושלם בהמשך
        }
      }
    } else if (e.type === 'message_delta') {
      m.stop_reason = e.delta.stop_reason
      m.stop_sequence = e.delta.stop_sequence ?? null
      m.usage.output_tokens = e.usage.output_tokens
      if (e.delta.container != null) m.container = e.delta.container
      for (const k of ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'server_tool_use']) {
        if (e.usage[k] != null) m.usage[k] = e.usage[k]
      }
    }
  }
}

/** לקוח מדומה: כל קריאה ל-stream() לוקחת את התסריט הבא */
function fakeClient(scripts) {
  const calls = []
  const client = {
    beta: {
      messages: {
        stream: vi.fn((params) => {
          const steps = scripts[calls.length]
          if (!steps) throw new Error(`unexpected model call #${calls.length + 1}`)
          const stream = new FakeStream(steps, params)
          calls.push({ params: structuredClone(params), stream })
          return stream
        }),
      },
    },
    messages: { create: vi.fn() },
  }
  return { client, calls }
}

/**
 * תסריט של תשובה אחת. בלוקים:
 * { text: 'a' | ['a','b'] }, { thinking: [...] }, { tool: { id, name, input } }, { serverTool: { id, name, input } },
 * { raw: contentBlock } (התחלה+סוף בלבד), { partialTool: { id, name, json } } (בלי סוף), { step } (צעד בקרה).
 */
function response({ model = OPUS, blocks = [], stop = 'end_turn', usage = {}, container = null } = {}) {
  const u = { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, ...usage }
  const out = [
    {
      type: 'message_start',
      message: {
        id: 'msg_test',
        type: 'message',
        role: 'assistant',
        model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: u.input_tokens, output_tokens: 1, cache_read_input_tokens: u.cache_read_input_tokens, cache_creation_input_tokens: u.cache_creation_input_tokens },
      },
    },
  ]
  let index = 0
  for (const b of blocks) {
    if (b.step) {
      out.push(b.step)
      continue
    }
    const i = index++
    if (b.text !== undefined) {
      out.push({ type: 'content_block_start', index: i, content_block: { type: 'text', text: '', citations: null } })
      for (const t of [].concat(b.text)) out.push({ type: 'content_block_delta', index: i, delta: { type: 'text_delta', text: t } })
      out.push({ type: 'content_block_stop', index: i })
    } else if (b.thinking) {
      out.push({ type: 'content_block_start', index: i, content_block: { type: 'thinking', thinking: '', signature: '' } })
      for (const t of [].concat(b.thinking)) out.push({ type: 'content_block_delta', index: i, delta: { type: 'thinking_delta', thinking: t } })
      out.push({ type: 'content_block_delta', index: i, delta: { type: 'signature_delta', signature: 'sig123' } })
      out.push({ type: 'content_block_stop', index: i })
    } else if (b.tool || b.serverTool) {
      const t = b.tool || b.serverTool
      const json = JSON.stringify(t.input)
      const half = Math.floor(json.length / 2)
      out.push({ type: 'content_block_start', index: i, content_block: { type: b.tool ? 'tool_use' : 'server_tool_use', id: t.id, name: t.name, input: {} } })
      out.push({ type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: json.slice(0, half) } })
      out.push({ type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: json.slice(half) } })
      out.push({ type: 'content_block_stop', index: i })
    } else if (b.partialTool) {
      const t = b.partialTool
      out.push({ type: 'content_block_start', index: i, content_block: { type: 'tool_use', id: t.id, name: t.name, input: {} } })
      out.push({ type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: t.json } })
    } else if (b.raw) {
      out.push({ type: 'content_block_start', index: i, content_block: b.raw })
      out.push({ type: 'content_block_stop', index: i })
    }
  }
  out.push({
    type: 'message_delta',
    delta: { stop_reason: stop, stop_sequence: null, container },
    usage: {
      output_tokens: u.output_tokens,
      input_tokens: u.input_tokens,
      cache_read_input_tokens: u.cache_read_input_tokens,
      cache_creation_input_tokens: u.cache_creation_input_tokens,
      ...(u.server_tool_use ? { server_tool_use: u.server_tool_use } : {}),
    },
  })
  out.push({ type: 'message_stop' })
  return out
}

/** סוג השגיאה שה-API מחזיר בגוף התשובה לכל סטטוס */
const ERROR_TYPE_BY_STATUS = { 400: 'invalid_request_error', 401: 'authentication_error', 402: 'billing_error', 403: 'permission_error', 404: 'not_found_error', 413: 'request_too_large', 429: 'rate_limit_error', 500: 'api_error', 503: 'api_error', 529: 'overloaded_error' }

/** שגיאת API כפי שה-SDK בונה אותה מתשובת HTTP */
function apiError(status, message, type = ERROR_TYPE_BY_STATUS[status] || 'api_error') {
  return Anthropic.APIError.generate(status, { type: 'error', error: { type, message } }, undefined, new Headers({ 'request-id': 'req_test' }))
}

// ===== עזרים =====

let events = []
const eventNames = () => events.map((e) => e.event)
const eventsOf = (name) => events.filter((e) => e.event === name).map((e) => e.data)
const assistants = () => h.db.messages.filter((m) => m.kind === 'assistant').sort((a, b) => a.seq - b.seq)
const toolResultsMsgs = () => h.db.messages.filter((m) => m.kind === 'tool_results')
const conversation = () => h.db.conversations.find((c) => c._id === CONV)
const flush = () => new Promise((r) => setImmediate(r))

let settings
function setup(scripts, { settingsOverride = {}, conv = {} } = {}) {
  settings = { webTools: true, githubTools: true, extraInstructions: '', ...settingsOverride }
  getAiSettings.mockResolvedValue(settings)
  const fc = fakeClient(scripts)
  getAnthropicClient.mockReturnValue(fc.client)
  Object.assign(conversation(), conv)
  return fc
}

const run = (extra = {}) => runAgentTurn({ conversationId: CONV, runId: RUN, user: USER, ...extra })

let errorSpy
beforeEach(() => {
  h.reset()
  vi.clearAllMocks()
  events = []
  publish.mockImplementation((runId, event, data) => {
    events.push({ runId, event, data: structuredClone(data) })
  })
  h.db.conversations.push({ _id: CONV, nextSeq: 1, titleSource: 'pending', title: 'שיחה חדשה', container: null, messageCount: 1, activeRun: { runId: RUN } })
  h.db.messages.push({ _id: 'umsg1', conversationId: CONV, seq: 0, kind: 'user', text: 'שלום, מה שלומך?', userName: USER.name, userId: USER.id, status: 'complete', content: null, attachments: [], createdAt: new Date(), updatedAt: new Date() })
  heartbeat.mockResolvedValue({ lost: false, stopRequested: false })
  releaseRun.mockResolvedValue(undefined)
  githubConfigured.mockReturnValue(false)
  accessibleRepos.mockResolvedValue([])
  getUserQuota.mockResolvedValue({ exceeded: null })
  getMonthlySpend.mockResolvedValue({ exceeded: false, spentUsd: 0, budgetUsd: 100 })
  recordUsage.mockResolvedValue(undefined)
  maybeGenerateTitle.mockResolvedValue(null)
  runReadTool.mockResolvedValue({ content: 'ok' })
  prepareWriteAction.mockResolvedValue({ ok: true, preview: { kind: 'commit' } })
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  // משחזר את כל ה-spyOn (console.error ומתודות המודלים המדומים) גם כשטסט נכשל באמצע
  vi.restoreAllMocks()
})

/** בדיקות משותפות לסוף כל ריצה: הנעילה שוחררה פעם אחת, ו-done הוא האירוע האחרון (ויחיד) */
function expectRunEnded(status) {
  expect(releaseRun).toHaveBeenCalledTimes(1)
  expect(releaseRun).toHaveBeenCalledWith(CONV, RUN)
  expect(eventNames().filter((n) => n === 'done')).toHaveLength(1)
  expect(events.at(-1)).toEqual({ runId: RUN, event: 'done', data: { status } })
  expect(events.every((e) => e.runId === RUN)).toBe(true)
  const doneOrder = publish.mock.invocationCallOrder[publish.mock.calls.findIndex((c) => c[1] === 'done')]
  expect(releaseRun.mock.invocationCallOrder[0]).toBeLessThan(doneOrder)
}

// ===== תשובה רגילה =====

describe('runAgentTurn — תשובה רגילה (end_turn)', () => {
  it('מזרים, שומר ומסיים: סדר האירועים, התוכן, הצריכה, שחרור הנעילה והכותרת', async () => {
    const { calls } = setup([
      response({
        blocks: [{ thinking: ['חושב', ' עוד'] }, { text: ['שלום', ' לך', '!'] }],
        usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 1000, cache_creation_input_tokens: 200 },
        container: { id: 'cont_new', expires_at: '2026-12-22T12:00:00Z' },
      }),
    ])
    maybeGenerateTitle.mockResolvedValue('כותרת חדשה')

    await run()

    expect(calls).toHaveLength(1)
    expect(eventNames()).toEqual(['run', 'message', 'thinking', 'thinking', 'text', 'text', 'text', 'message', 'title', 'done'])
    expect(events[0].data).toEqual({ runId: RUN, conversationId: CONV })

    const [msg] = assistants()
    const streamingEvent = events[1].data.message
    expect(streamingEvent).toMatchObject({ id: msg._id, kind: 'assistant', status: 'streaming', model: OPUS, text: '' })
    expect(eventsOf('thinking')).toEqual([
      { messageId: msg._id, delta: 'חושב' },
      { messageId: msg._id, delta: ' עוד' },
    ])
    expect(eventsOf('text').map((d) => d.delta)).toEqual(['שלום', ' לך', '!'])
    expect(eventsOf('text').every((d) => d.messageId === msg._id)).toBe(true)

    // ההודעה השמורה
    expect(msg).toMatchObject({ status: 'complete', stopReason: 'end_turn', model: OPUS, text: 'שלום לך!', runId: RUN, userId: USER.id, userName: USER.name, error: null })
    expect(msg.content).toEqual([
      { type: 'thinking', thinking: 'חושב עוד', signature: 'sig123' },
      { type: 'text', text: 'שלום לך!', citations: null },
    ])
    // Opus 5.5: 100×4 + 200×4×1.25 + 1000×0.2 + 50×20 = 2600 למיליון
    expect(msg.usage).toEqual({ inputTokens: 100, outputTokens: 50, cacheReadTokens: 1000, cacheWriteTokens: 200, webSearches: 0, costUsd: 0.0026 })

    const completeEvent = events[7].data.message
    expect(completeEvent).toMatchObject({ id: msg._id, status: 'complete', text: 'שלום לך!', thinking: 'חושב עוד', tools: [], actions: [] })

    // צריכה
    expect(recordUsage).toHaveBeenCalledTimes(1)
    expect(recordUsage).toHaveBeenCalledWith({
      user: USER,
      conversationId: CONV,
      messageId: msg._id,
      model: OPUS,
      purpose: 'chat',
      usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 1000, cacheWriteTokens: 200, webSearches: 0 },
      costUsd: 0.0026,
    })

    // השיחה: המודל האחרון והמכולה
    expect(conversation().lastModel).toBe(OPUS)
    expect(conversation().container).toEqual({ id: 'cont_new', expiresAt: new Date('2026-12-22T12:00:00Z') })

    // כותרת: פעם אחת, אחרי שחרור הנעילה ולפני done
    expect(maybeGenerateTitle).toHaveBeenCalledTimes(1)
    expect(maybeGenerateTitle).toHaveBeenCalledWith({ conversationId: CONV, user: USER, client: getAnthropicClient.mock.results[0].value })
    expect(releaseRun.mock.invocationCallOrder[0]).toBeLessThan(maybeGenerateTitle.mock.invocationCallOrder[0])
    expect(eventsOf('title')).toEqual([{ title: 'כותרת חדשה' }])
    expectRunEnded('complete')
  })

  it('כשאין כותרת חדשה — אין אירוע title; כשיצירת הכותרת זורקת — done עדיין נשלח', async () => {
    setup([response({ blocks: [{ text: 'א' }] })])
    await run()
    expect(eventNames()).not.toContain('title')
    expectRunEnded('complete')

    h.reset()
    h.db.conversations.push({ _id: CONV, nextSeq: 1, titleSource: 'pending', container: null })
    vi.clearAllMocks()
    events = []
    setup([response({ blocks: [{ text: 'ב' }] })])
    maybeGenerateTitle.mockRejectedValue(new Error('title failed'))
    await run()
    expect(eventNames()).not.toContain('title')
    expectRunEnded('complete')
  })

  it('שמירת ביניים: כל 700ms הטקסט שהצטבר נכתב להודעה שבכתיבה (רק אם השתנה)', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    const reached = deferred()
    const release = deferred()
    setup([response({ blocks: [{ text: ['חלק ראשון'] }, { step: { reached } }, { step: { wait: release.promise } }, { text: ' ועוד' }] })])

    const p = run()
    await reached.promise
    await vi.advanceTimersByTimeAsync(700)
    await flush()
    const [msg] = assistants()
    expect(msg.status).toBe('streaming')
    expect(msg.text).toBe('חלק ראשון')
    const flushes = () => h.db.ops.filter(([c, op, f, u]) => c === 'messages' && op === 'updateOne' && f.status === 'streaming' && u.$set && 'text' in u.$set)
    expect(flushes()).toHaveLength(1)
    expect(flushes()[0][2]).toEqual({ _id: msg._id, status: 'streaming' })

    // אין שינוי בטקסט — אין כתיבה נוספת; heartbeat בכל שמירה שנייה
    await vi.advanceTimersByTimeAsync(700)
    await flush()
    expect(flushes()).toHaveLength(1)
    expect(heartbeat).toHaveBeenCalledTimes(2) // לפני הקריאה + בתוך ההזרמה

    release.resolve()
    await p
    expect(assistants()[0]).toMatchObject({ status: 'complete', text: 'חלק ראשון ועוד' })
    expectRunEnded('complete')
  })

  it('fallback בשרת: אירוע notice, והעלות לפי המודל שענה בפועל', async () => {
    setup([
      response({
        blocks: [{ raw: { type: 'fallback', from: { model: OPUS }, to: { model: SONNET } } }, { text: 'תשובה' }],
        usage: { input_tokens: 1000, output_tokens: 100 },
      }),
    ])
    await run()
    const [msg] = assistants()
    expect(eventsOf('notice')).toEqual([{ messageId: msg._id, kind: 'fallback' }])
    // אחרי fallback אין שורה ריקה לפני הטקסט הראשון (אין טקסט קודם)
    expect(eventsOf('text').map((d) => d.delta)).toEqual(['תשובה'])
    expect(msg.model).toBe(SONNET)
    // Sonnet 5.5: 1000×2 + 100×10 = 3000 למיליון
    expect(recordUsage).toHaveBeenCalledWith(expect.objectContaining({ model: SONNET, costUsd: 0.003 }))
    expect(msg.usage.costUsd).toBe(0.003)
    expect(conversation().lastModel).toBe(SONNET)
    expect(events.at(-2).data.message.fallback).toBe(true)
  })

  it('compaction: אירוע notice מסוג compaction', async () => {
    setup([response({ blocks: [{ raw: { type: 'compaction', content: 'סיכום' } }, { text: 'המשך' }] })])
    await run()
    const [msg] = assistants()
    expect(eventsOf('notice')).toEqual([{ messageId: msg._id, kind: 'compaction' }])
    expect(eventsOf('text').map((d) => d.delta)).toEqual(['המשך'])
    expect(events.at(-2).data.message.compacted).toBe(true)
  })
})

// ===== פרמטרי הבקשה =====

describe('runAgentTurn — פרמטרי הבקשה', () => {
  it('ברירת המחדל (Opus 5.5): מודל, max_tokens, הנחיה, מטמון, compaction, fallbacks, חשיבה ו-effort', async () => {
    const { calls } = setup([response({ blocks: [{ text: 'א' }] })], { settingsOverride: { extraInstructions: 'ענה בקיצור.' } })
    await run()
    const p = calls[0].params
    expect(p.model).toBe(OPUS)
    expect(p.max_tokens).toBe(64000)
    expect(p.system).toEqual([{ type: 'text', text: buildSystemPrompt({ repos: [], githubTools: false, webTools: true, extraInstructions: 'ענה בקיצור.', today: todayHebrew() }) }])
    expect(p.system[0].text).toContain('ענה בקיצור.')
    expect(p.cache_control).toEqual({ type: 'ephemeral' })
    expect(p.context_management).toEqual({ edits: [{ type: 'compact_20260112' }] })
    expect(p.betas).toEqual(['compact-2026-01-12', 'server-side-fallback-2026-07-01'])
    expect(p.fallbacks).toBe('default')
    expect(p.thinking).toEqual({ type: 'adaptive', display: 'summarized' })
    expect(p.output_config).toEqual({ effort: 'medium' })
    expect(p.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: '[מאת: ישראל]\nשלום, מה שלומך?' }] }])
    expect(p).not.toHaveProperty('container')
  })

  it('effort שהמנהל הגדיר נשלח; מודל מבוקש מופעל גובר על ברירת המחדל', async () => {
    const { calls } = setup([response({ model: SONNET, blocks: [{ text: 'א' }] })], { settingsOverride: { models: [{ id: SONNET, enabled: true, effort: 'xhigh' }] } })
    await run({ modelId: SONNET })
    expect(calls[0].params.model).toBe(SONNET)
    expect(calls[0].params.output_config).toEqual({ effort: 'xhigh' })
    expect(assistants()[0].model).toBe(SONNET)
  })

  it('Haiku 5.5: בלי fallbacks ובלי בטא ה-fallback, אבל עם חשיבה ו-effort', async () => {
    const { calls } = setup([response({ model: HAIKU, blocks: [{ text: 'א' }] })])
    await run({ modelId: HAIKU })
    const p = calls[0].params
    expect(p.model).toBe(HAIKU)
    expect(p.betas).toEqual(['compact-2026-01-12'])
    expect(p).not.toHaveProperty('fallbacks')
    expect(p.thinking).toEqual({ type: 'adaptive', display: 'summarized' })
    expect(p.output_config).toEqual({ effort: 'medium' })
  })

  it('מודל מותאם (לא מובנה): בלי חשיבה, בלי effort ובלי fallbacks', async () => {
    const { calls } = setup([response({ model: 'claude-custom-9', blocks: [{ text: 'א' }] })], {
      settingsOverride: { models: [{ id: 'claude-custom-9', enabled: true, effort: 'high' }], defaultModel: 'claude-custom-9' },
    })
    await run()
    const p = calls[0].params
    expect(p.model).toBe('claude-custom-9')
    expect(p).not.toHaveProperty('thinking')
    expect(p).not.toHaveProperty('output_config')
    expect(p).not.toHaveProperty('fallbacks')
    expect(p.betas).toEqual(['compact-2026-01-12'])
  })

  it('כלים: גיטהאב רק כשמוגדר ומופעל, כלי רשת כשלא כובו; בלי כלים — אין שדה tools', async () => {
    const githubNames = githubToolDefinitions().map((t) => t.name)
    const webTools = [
      { type: 'web_search_20260318', name: 'web_search', max_uses: 8 },
      { type: 'web_fetch_20260318', name: 'web_fetch', max_uses: 8 },
    ]

    // גיטהאב לא מוגדר בשרת
    let fc = setup([response({ blocks: [{ text: 'א' }] })])
    await run()
    expect(fc.calls[0].params.tools).toEqual(webTools)
    expect(accessibleRepos).not.toHaveBeenCalled()

    // מוגדר ומופעל
    githubConfigured.mockReturnValue(true)
    accessibleRepos.mockResolvedValue([{ name: 'otzaria', description: 'האפליקציה', private: false }])
    fc = setup([response({ blocks: [{ text: 'א' }] })])
    await run()
    const tools = fc.calls[0].params.tools
    expect(tools.map((t) => t.name)).toEqual([...githubNames, 'web_search', 'web_fetch'])
    expect(tools.slice(-2)).toEqual(webTools)
    expect(accessibleRepos).toHaveBeenCalledWith(settings)
    expect(fc.calls[0].params.system[0].text).toContain('- otzaria — האפליקציה')

    // מוגדר אבל כבוי בהגדרות + רשת כבויה → אין כלים בכלל
    accessibleRepos.mockClear()
    fc = setup([response({ blocks: [{ text: 'א' }] })], { settingsOverride: { githubTools: false, webTools: false } })
    await run()
    expect(fc.calls[0].params).not.toHaveProperty('tools')
    expect(accessibleRepos).not.toHaveBeenCalled()

    // רשימת המאגרים נכשלה — ממשיכים בלעדיה
    accessibleRepos.mockRejectedValue(new Error('github down'))
    fc = setup([response({ blocks: [{ text: 'א' }] })], { settingsOverride: { webTools: false } })
    await run()
    expect(fc.calls[0].params.tools.map((t) => t.name)).toEqual(githubNames)
    expect(fc.calls[0].params.system[0].text).toContain('(the list is unavailable right now')
  })

  it('container נשלח רק כשהוא שמור ועוד לא פג (עם מרווח 30 שניות)', async () => {
    let fc = setup([response({ blocks: [{ text: 'א' }] })], { conv: { container: { id: 'cont_live', expiresAt: new Date(Date.now() + 10 * 60_000) } } })
    await run()
    expect(fc.calls[0].params.container).toBe('cont_live')

    fc = setup([response({ blocks: [{ text: 'א' }] })], { conv: { container: { id: 'cont_soon', expiresAt: new Date(Date.now() + 10_000) } } })
    await run()
    expect(fc.calls[0].params).not.toHaveProperty('container')

    fc = setup([response({ blocks: [{ text: 'א' }] })], { conv: { container: { id: 'cont_old', expiresAt: new Date(Date.now() - 60_000) } } })
    await run()
    expect(fc.calls[0].params).not.toHaveProperty('container')

    fc = setup([response({ blocks: [{ text: 'א' }] })], { conv: { container: { id: 'cont_noexp', expiresAt: null } } })
    await run()
    expect(fc.calls[0].params).not.toHaveProperty('container')
  })
})

// ===== לולאת כלים =====

describe('runAgentTurn — לולאת כלים', () => {
  it('כלי קריאה של גיטהאב: מורץ, הודעת tool_results נוספת, וקריאה שנייה עם התוצאה עד end_turn', async () => {
    githubConfigured.mockReturnValue(true)
    const input = { repo: 'otzaria', path: 'README.md' }
    const { calls } = setup([
      response({ blocks: [{ text: 'אבדוק את הקובץ.' }, { tool: { id: 'toolu_1', name: 'github_read_file', input } }], stop: 'tool_use' }),
      response({ blocks: [{ text: 'הנה התשובה.' }] }),
    ])
    runReadTool.mockResolvedValue({ content: '# Otzaria' })

    await run()

    expect(calls).toHaveLength(2)
    expect(runReadTool).toHaveBeenCalledTimes(1)
    expect(runReadTool).toHaveBeenCalledWith('github_read_file', input, settings)

    const [first, second] = assistants()
    expect(first).toMatchObject({ status: 'complete', stopReason: 'tool_use', text: 'אבדוק את הקובץ.' })
    // התוכן נשמר נקי — בלי מאגר ה-JSON הפנימי של ה-SDK
    expect(first.content[1]).toEqual({ type: 'tool_use', id: 'toolu_1', name: 'github_read_file', input })
    expect(second).toMatchObject({ status: 'complete', stopReason: 'end_turn', text: 'הנה התשובה.' })

    const [results] = toolResultsMsgs()
    expect(results).toMatchObject({ status: 'complete', runId: RUN, userId: USER.id, userName: USER.name })
    expect(results.content).toEqual([{ type: 'tool_result', tool_use_id: 'toolu_1', content: '# Otzaria' }])
    expect(first.seq).toBeLessThan(results.seq)
    expect(results.seq).toBeLessThan(second.seq)
    // הודעת tool_results לא נספרת במונה ההודעות של השיחה
    expect(conversation().messageCount).toBe(3)

    // הקריאה השנייה: ההיסטוריה כוללת את תשובת הכלי
    expect(calls[1].params.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: '[מאת: ישראל]\nשלום, מה שלומך?' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'אבדוק את הקובץ.', citations: null }, { type: 'tool_use', id: 'toolu_1', name: 'github_read_file', input }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '# Otzaria' }] },
    ])

    // אירועים
    expect(eventsOf('tool')).toEqual([{ messageId: first._id, tool: { id: 'toolu_1', name: 'github_read_file', icon: 'description', label: 'קריאת otzaria/README.md', server: false } }])
    const msgEvents = eventsOf('message').map((d) => [d.message.kind, d.message.status])
    expect(msgEvents).toEqual([
      ['assistant', 'streaming'],
      ['assistant', 'complete'],
      ['tool_results', 'complete'],
      ['assistant', 'streaming'],
      ['assistant', 'complete'],
    ])
    expect(eventsOf('message')[2].message.results).toEqual([{ toolUseId: 'toolu_1', isError: false, preview: '# Otzaria' }])
    // מגבלת המכסה נבדקת לפני הקריאה השנייה בלבד
    expect(getUserQuota).toHaveBeenCalledTimes(1)
    expect(getUserQuota).toHaveBeenCalledWith(USER.id, settings)
    expect(getMonthlySpend).toHaveBeenCalledTimes(1)
    // לפני כל קריאה, ובדיקה שהנעילה עדיין שלנו אחרי הכלים (לפני כתיבת התוצאות)
    expect(heartbeat).toHaveBeenCalledTimes(3)
    expect(heartbeat.mock.invocationCallOrder[1]).toBeGreaterThan(runReadTool.mock.invocationCallOrder[0])
    expect(recordUsage).toHaveBeenCalledTimes(2)
    expect(maybeGenerateTitle).toHaveBeenCalledTimes(1)
    expectRunEnded('complete')
  })

  it('כמה כלים: מורצים במקביל, התוצאות בסדר ה-tool_use; שגיאת כלי וכלי לא מוכר — is_error', async () => {
    githubConfigured.mockReturnValue(true)
    setup([
      response({
        blocks: [
          { tool: { id: 't1', name: 'github_get_tree', input: { repo: 'otzaria' } } },
          { tool: { id: 't2', name: 'github_read_file', input: { repo: 'otzaria', path: 'missing.txt' } } },
          { tool: { id: 't3', name: 'mystery_tool', input: {} } },
          { tool: { id: 't4', name: 'github_list_branches', input: { repo: 'otzaria' } } },
        ],
        stop: 'tool_use',
      }),
      response({ blocks: [{ text: 'סיימתי' }] }),
    ])
    const slow = deferred()
    runReadTool.mockImplementation(async (name) => {
      if (name === 'github_get_tree') {
        await slow.promise
        return { content: 'tree' }
      }
      if (name === 'github_read_file') return { content: 'Not found: missing.txt', isError: true }
      if (name === 'github_list_branches') {
        slow.resolve() // הכלי הראשון ממתין לזה — הוכחה שהם רצים במקביל
        return { content: '' }
      }
      throw new Error(`unexpected ${name}`)
    })
    await run()
    expect(toolResultsMsgs()[0].content).toEqual([
      { type: 'tool_result', tool_use_id: 't1', content: 'tree' },
      { type: 'tool_result', tool_use_id: 't2', content: 'Not found: missing.txt', is_error: true },
      { type: 'tool_result', tool_use_id: 't3', is_error: true, content: 'Unknown tool mystery_tool' },
      { type: 'tool_result', tool_use_id: 't4', content: '(empty)' },
    ])
    expect(runReadTool).toHaveBeenCalledTimes(3)
    expectRunEnded('complete')
  })

  it('בלוקי טקסט שמופרדים בכלי שרת מקבלים delta של שורה ריקה; חשיבה ביניהם לא מפרידה', async () => {
    setup([
      response({
        blocks: [
          { text: 'מחפש.' },
          { serverTool: { id: 'srv_1', name: 'web_search', input: { query: 'אוצריא' } } },
          { raw: { type: 'web_search_tool_result', tool_use_id: 'srv_1', content: [] } },
          { text: 'מצאתי' },
          { thinking: ['רגע'] },
          { text: ' הכל.' },
        ],
        usage: { server_tool_use: { web_search_requests: 1 } },
      }),
    ])
    await run()
    const [msg] = assistants()
    expect(eventsOf('text').map((d) => d.delta)).toEqual(['מחפש.', '\n\n', 'מצאתי', ' הכל.'])
    expect(eventsOf('tool')).toEqual([{ messageId: msg._id, tool: { id: 'srv_1', name: 'web_search', icon: 'public', label: 'חיפוש ברשת: אוצריא', server: true } }])
    expect(msg.text).toBe('מחפש.\n\nמצאתי הכל.')
    expect(msg.usage.webSearches).toBe(1)
    // כלי שרת לא מורץ אצלנו ואין הודעת tool_results
    expect(runReadTool).not.toHaveBeenCalled()
    expect(toolResultsMsgs()).toHaveLength(0)
    expectRunEnded('complete')
  })

  it('קבצים מצורפים נקראים מ-GridFS פעם אחת בתור, גם על פני כמה סבבי כלים (ושוב בתור הבא)', async () => {
    githubConfigured.mockReturnValue(true)
    const files = [
      { _id: 'att_pdf', kind: 'pdf', filename: 'a.pdf', contentType: 'application/pdf', gridfsId: 'g_pdf' },
      { _id: 'att_img', kind: 'image', filename: 'b.png', contentType: 'image/png', gridfsId: 'g_img' },
      { _id: 'att_txt', kind: 'text', filename: 'c.txt', contentType: 'text/plain', gridfsId: 'g_txt', extractedText: 'טקסט' },
    ]
    h.db.messages[0].attachments = files.map((f) => f._id)
    const findSpy = vi.spyOn(AiAttachment, 'find').mockImplementation((filter) => new h.Query(() => files.filter((f) => filter._id.$in.includes(f._id))))
    getFileFromGridFS.mockImplementation(async (gridfsId) => Buffer.from(`bytes:${gridfsId}`))
    const tool = (id) => response({ blocks: [{ tool: { id, name: 'github_list_repos', input: {} } }], stop: 'tool_use' })
    const { calls } = setup([tool('t1'), tool('t2'), response({ blocks: [{ text: 'סיימתי' }] })])

    await run()

    expect(calls).toHaveLength(3)
    // PDF ותמונה — קריאה אחת לכל קובץ בכל התור; קובץ טקסט לא נקרא מ-GridFS בכלל
    expect(getFileFromGridFS).toHaveBeenCalledTimes(2)
    expect(getFileFromGridFS.mock.calls.map((c) => c[0]).sort()).toEqual(['g_img', 'g_pdf'])
    expect(findSpy).toHaveBeenCalledTimes(1)
    const b64 = (s) => Buffer.from(s).toString('base64')
    const expectedBlocks = [
      { type: 'document', title: 'a.pdf', source: { type: 'base64', media_type: 'application/pdf', data: b64('bytes:g_pdf') } },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: b64('bytes:g_img') } },
      { type: 'document', title: 'c.txt', source: { type: 'text', media_type: 'text/plain', data: 'טקסט' } },
    ]
    // כל הקריאות למודל מקבלות את אותם בלוקים, בסדר הקבצים בהודעה
    for (const c of calls) {
      expect(c.params.messages[0]).toEqual({ role: 'user', content: [...expectedBlocks, { type: 'text', text: '[מאת: ישראל]\nשלום, מה שלומך?' }] })
    }
    expectRunEnded('complete')

    // תור חדש — מטמון חדש (המטמון אינו משותף בין תורות)
    setup([response({ blocks: [{ text: 'שוב' }] })])
    await run()
    expect(getFileFromGridFS).toHaveBeenCalledTimes(4)
    expect(findSpy).toHaveBeenCalledTimes(2)
  })

  it('הגעה למספר הצעדים המרבי (40) — הודעת שגיאה ו-done error', async () => {
    githubConfigured.mockReturnValue(true)
    const scripts = Array.from({ length: 40 }, (_, i) => response({ blocks: [{ tool: { id: `t${i}`, name: 'github_list_repos', input: {} } }], stop: 'tool_use' }))
    const { calls } = setup(scripts)
    await run()
    expect(calls).toHaveLength(40)
    const last = assistants().at(-1)
    expect(last).toMatchObject({ status: 'error', error: 'הסוכן הגיע למספר הצעדים המרבי בתור אחד. אפשר לכתוב "המשך" כדי שימשיך.', content: [], text: '' })
    expect(eventsOf('error')).toEqual([{ message: last.error }])
    expect(maybeGenerateTitle).not.toHaveBeenCalled()
    expectRunEnded('error')
  })
})

// ===== כלי כתיבה =====

describe('runAgentTurn — כלי כתיבה (אישור של אדם)', () => {
  it('github_commit_changes מוכן לאישור: awaiting_approval, פעולות ממתינות, טיוטת תוצאות, approval, בלי קריאה שנייה', async () => {
    githubConfigured.mockReturnValue(true)
    const commitInput = { repo: 'otzaria', branch: 'ai/fix-typo', message: 'Fix typo', changes: [{ path: 'README.md', content: 'x' }] }
    const prInput = { repo: 'otzaria', head: 'ai/fix-typo', title: 'Fix typo' }
    const { calls } = setup([
      response({
        blocks: [
          { text: 'אציע שינוי.' },
          { tool: { id: 't_read', name: 'github_read_file', input: { repo: 'otzaria', path: 'README.md' } } },
          { tool: { id: 't_commit', name: 'github_commit_changes', input: commitInput } },
          { tool: { id: 't_pr', name: 'github_create_pull_request', input: prInput } },
        ],
        stop: 'tool_use',
      }),
    ])
    runReadTool.mockResolvedValue({ content: 'README body' })
    // הכנת הקומיט מסתיימת אחרי הכנת ה-PR — הסדר בתוצאה עדיין לפי ה-tool_use
    const commitGate = deferred()
    prepareWriteAction.mockImplementation(async (name) => {
      if (name === 'github_commit_changes') {
        await commitGate.promise
        return { ok: true, preview: { kind: 'commit', diff: '-a\n+b' } }
      }
      commitGate.resolve()
      return { ok: true, preview: { kind: 'pr', title: 'Fix typo' } }
    })

    await run()

    expect(calls).toHaveLength(1)
    expect(prepareWriteAction).toHaveBeenCalledWith('github_commit_changes', commitInput, settings)
    expect(prepareWriteAction).toHaveBeenCalledWith('github_create_pull_request', prInput, settings)
    const [msg] = assistants()
    expect(msg.status).toBe('awaiting_approval')
    expect(msg.stopReason).toBe('tool_use')
    expect(msg.actions).toEqual([
      { toolUseId: 't_commit', name: 'github_commit_changes', input: commitInput, preview: { kind: 'commit', diff: '-a\n+b' }, status: 'pending' },
      { toolUseId: 't_pr', name: 'github_create_pull_request', input: prInput, preview: { kind: 'pr', title: 'Fix typo' }, status: 'pending' },
    ])
    expect(msg.toolResultsDraft).toEqual([{ type: 'tool_result', tool_use_id: 't_read', content: 'README body' }])
    expect(toolResultsMsgs()).toHaveLength(0)

    const finalMsgEvent = eventsOf('message').at(-1).message
    expect(finalMsgEvent).toMatchObject({ id: msg._id, status: 'awaiting_approval' })
    expect(finalMsgEvent.actions.map((a) => [a.toolUseId, a.status])).toEqual([
      ['t_commit', 'pending'],
      ['t_pr', 'pending'],
    ])
    expect(eventsOf('approval')).toEqual([{ messageId: msg._id }])
    expect(eventNames().slice(-3)).toEqual(['message', 'approval', 'done'])
    expect(maybeGenerateTitle).not.toHaveBeenCalled()
    expectRunEnded('awaiting_approval')
  })

  it('הכנה שנכשלה: תוצאת שגיאה מיידית והלולאה ממשיכה', async () => {
    githubConfigured.mockReturnValue(true)
    const { calls } = setup([
      response({ blocks: [{ tool: { id: 't_commit', name: 'github_commit_changes', input: { repo: 'archived-repo', branch: 'main', message: 'x', changes: [] } } }], stop: 'tool_use' }),
      response({ blocks: [{ text: 'המאגר בארכיון, לא ניתן לכתוב בו.' }] }),
    ])
    prepareWriteAction.mockResolvedValue({ ok: false, error: 'Repository Otzaria/archived-repo is archived (read-only).' })
    await run()
    expect(calls).toHaveLength(2)
    expect(assistants()[0].status).toBe('complete')
    expect(assistants()[0].actions).toBeUndefined()
    expect(toolResultsMsgs()[0].content).toEqual([{ type: 'tool_result', tool_use_id: 't_commit', is_error: true, content: 'Repository Otzaria/archived-repo is archived (read-only).' }])
    expect(calls[1].params.messages.at(-1)).toEqual({ role: 'user', content: toolResultsMsgs()[0].content })
    expect(eventNames()).not.toContain('approval')
    expectRunEnded('complete')
  })
})

// ===== עצירה =====

describe('runAgentTurn — עצירה', () => {
  it('בקשת עצירה באמצע ההזרמה: abort, נשמרים רק בלוקי הטקסט החלקיים, סטטוס stopped', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    const reached = deferred()
    const never = new Promise(() => {})
    const { calls } = setup([
      response({
        blocks: [
          { thinking: ['חושב'] },
          { text: ['תשובה ', 'חלקית'] },
          { partialTool: { id: 't1', name: 'github_read_file', json: '{"repo":"otz' } },
          { step: { reached } },
          { step: { wait: never } },
          { text: 'לא יגיע' },
        ],
      }),
    ])
    heartbeat.mockResolvedValueOnce({ lost: false, stopRequested: false }).mockResolvedValue({ lost: false, stopRequested: true })

    const p = run()
    await reached.promise
    await vi.advanceTimersByTimeAsync(700)
    await flush()
    expect(calls[0].stream.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(700)
    await flush()
    await p

    expect(calls[0].stream.aborted).toBe(true)
    expect(calls).toHaveLength(1)
    const [msg] = assistants()
    expect(msg).toMatchObject({ status: 'stopped', error: null, text: 'תשובה חלקית' })
    expect(msg.content).toEqual([{ type: 'text', text: 'תשובה חלקית' }])
    // הצריכה החלקית נרשמת גם בעצירה
    expect(recordUsage).toHaveBeenCalledWith(expect.objectContaining({ messageId: msg._id, model: OPUS, purpose: 'chat', usage: expect.objectContaining({ inputTokens: 100, outputTokens: 1 }) }))
    expect(eventsOf('message').at(-1).message).toMatchObject({ id: msg._id, status: 'stopped', text: 'תשובה חלקית' })
    expect(eventNames()).not.toContain('error')
    expect(maybeGenerateTitle).not.toHaveBeenCalled()
    expectRunEnded('stopped')
  })

  it('הנעילה אבדה באמצע ההזרמה: abort וסיום כ-stopped', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    const reached = deferred()
    const { calls } = setup([response({ blocks: [{ text: 'חלק' }, { step: { reached } }, { step: { wait: new Promise(() => {}) } }] })])
    heartbeat.mockResolvedValueOnce({ lost: false, stopRequested: false }).mockResolvedValue({ lost: true, stopRequested: false })
    const p = run()
    await reached.promise
    await vi.advanceTimersByTimeAsync(1400)
    await flush()
    await p
    expect(calls[0].stream.aborted).toBe(true)
    expect(assistants()[0].status).toBe('stopped')
    expectRunEnded('stopped')
  })

  it('עצירה שהתבקשה לפני הקריאה: אין קריאה למודל ואין הודעה חדשה', async () => {
    const { client, calls } = setup([response({ blocks: [{ text: 'א' }] })])
    heartbeat.mockResolvedValue({ lost: false, stopRequested: true })
    await run()
    expect(client.beta.messages.stream).not.toHaveBeenCalled()
    expect(calls).toHaveLength(0)
    expect(assistants()).toHaveLength(0)
    expect(eventNames()).toEqual(['run', 'done'])
    expectRunEnded('stopped')
  })

  it('עצירה בין סבבי כלים: הסבב הראשון נשמר, אין קריאה שנייה', async () => {
    githubConfigured.mockReturnValue(true)
    const { calls } = setup([
      response({ blocks: [{ tool: { id: 't1', name: 'github_list_repos', input: {} } }], stop: 'tool_use' }),
      response({ blocks: [{ text: 'לא יגיע' }] }),
    ])
    heartbeat.mockResolvedValueOnce({ lost: false, stopRequested: false }).mockResolvedValue({ lost: false, stopRequested: true })
    await run()
    expect(calls).toHaveLength(1)
    expect(toolResultsMsgs()).toHaveLength(1)
    expect(maybeGenerateTitle).not.toHaveBeenCalled()
    expectRunEnded('stopped')
  })

  it('הנעילה אבדה לפני קריאה (ריצה אחרת לקחה את השיחה): אין קריאה, done אינו complete', async () => {
    githubConfigured.mockReturnValue(true)
    const { calls } = setup([
      response({ blocks: [{ tool: { id: 't1', name: 'github_list_repos', input: {} } }], stop: 'tool_use' }),
      response({ blocks: [{ text: 'לא יגיע' }] }),
    ])
    heartbeat.mockResolvedValueOnce({ lost: false, stopRequested: false }).mockResolvedValue({ lost: true, stopRequested: false })
    await run()
    expect(calls).toHaveLength(1)
    expect(maybeGenerateTitle).not.toHaveBeenCalled()
    // התור לא הושלם — הוא נקטע כמו עצירה (כמו אובדן נעילה באמצע ההזרמה)
    expectRunEnded('stopped')
  })
})

// ===== הנעילה בזמן הרצת הכלים =====

describe('runAgentTurn — הנעילה בזמן הרצת הכלים', () => {
  const TAKEOVER_ERROR = 'התשובה נקטעה (השרת הופעל מחדש). אפשר לנסות שוב.'
  const readTool = () => response({ blocks: [{ text: 'בודק.' }, { tool: { id: 't1', name: 'github_get_tree', input: { repo: 'otzaria' } } }], stop: 'tool_use' })
  const OK = { lost: false, stopRequested: false }

  /** מה ש-acquireRun של ריצה אחרת עושה כשהוא לוקח נעילה "מתה": ההודעות שבכתיבה של הריצה הזו נסגרות כשגיאה */
  const takeOver = () => {
    for (const m of h.db.messages) if (m.runId === RUN && m.status === 'streaming') Object.assign(m, { status: 'error', error: TAKEOVER_ERROR })
  }

  /** כלי קריאה שממתין עד ששחררו אותו */
  const slowTool = (content = 'tree') => {
    const started = deferred()
    const gate = deferred()
    runReadTool.mockImplementation(async () => {
      started.resolve()
      await gate.promise
      return { content }
    })
    return { started, gate }
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    githubConfigured.mockReturnValue(true)
  })

  it('כלים איטיים: heartbeat כל 20 שניות בזמן הכלים, והתוצאות נשמרות כרגיל', async () => {
    const { calls } = setup([readTool(), response({ blocks: [{ text: 'סיימתי' }] })])
    const { started, gate } = slowTool()

    const p = run()
    await started.promise
    expect(heartbeat).toHaveBeenCalledTimes(1) // לפני הקריאה
    await vi.advanceTimersByTimeAsync(19_999)
    expect(heartbeat).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(heartbeat).toHaveBeenCalledTimes(2)
    // 100 שניות — יותר מ-STALE_MS (90 שניות) — והנעילה מתעדכנת לאורך כל הדרך
    await vi.advanceTimersByTimeAsync(80_000)
    expect(heartbeat).toHaveBeenCalledTimes(6)
    expect(heartbeat.mock.calls.every((c) => c[0] === CONV && c[1] === RUN)).toBe(true)
    expect(toolResultsMsgs()).toHaveLength(0)

    gate.resolve()
    await p

    expect(calls).toHaveLength(2)
    expect(toolResultsMsgs()[0].content).toEqual([{ type: 'tool_result', tool_use_id: 't1', content: 'tree' }])
    expect(assistants().map((m) => m.status)).toEqual(['complete', 'complete'])
    // + בדיקה אחרי הכלים + לפני הקריאה השנייה; ה-heartbeat של הכלים כבר לא רץ
    expect(heartbeat).toHaveBeenCalledTimes(8)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(heartbeat).toHaveBeenCalledTimes(8)
    expectRunEnded('complete')
  })

  it('הנעילה אבדה בזמן הכלים (ריצה אחרת לקחה את השיחה): מפסיקים לחכות, בלי tool_results ובלי לדרוס את ההודעה, done stopped', async () => {
    const { calls } = setup([readTool(), response({ blocks: [{ text: 'לא יגיע' }] })])
    const { started, gate } = slowTool()
    heartbeat.mockResolvedValueOnce(OK).mockImplementation(async () => {
      takeOver()
      return { lost: true, stopRequested: false }
    })

    const p = run()
    await started.promise
    await vi.advanceTimersByTimeAsync(20_000)
    await p // הריצה הסתיימה בלי לחכות לכלי

    expect(calls).toHaveLength(1)
    expect(toolResultsMsgs()).toHaveLength(0)
    const [msg] = assistants()
    // ההודעה נשארת כפי שהריצה החדשה סגרה אותה — בלי התוכן, הסטטוס וה-stopReason של הריצה הישנה
    expect(msg).toMatchObject({ status: 'error', error: TAKEOVER_ERROR, stopReason: null, content: [] })
    expect(eventsOf('message').map((d) => d.message.status)).toEqual(['streaming'])
    expect(maybeGenerateTitle).not.toHaveBeenCalled()
    expectRunEnded('stopped')

    // הכלי שהסתיים מאוחר יותר לא כותב כלום
    const opsBefore = h.db.ops.length
    const eventsBefore = events.length
    gate.resolve()
    await flush()
    await flush()
    expect(h.db.ops.length).toBe(opsBefore)
    expect(events.length).toBe(eventsBefore)
  })

  it('הנעילה אבדה עד סוף הכלים (נבדק לפני הכתיבה): בלי פעולות לאישור, בלי טיוטה ובלי דריסה', async () => {
    const commitInput = { repo: 'otzaria', branch: 'ai/x', message: 'x', changes: [{ path: 'a', content: 'b' }] }
    const { calls } = setup([
      response({ blocks: [{ tool: { id: 't_read', name: 'github_read_file', input: { repo: 'otzaria', path: 'a' } } }, { tool: { id: 't_commit', name: 'github_commit_changes', input: commitInput } }], stop: 'tool_use' }),
    ])
    heartbeat.mockResolvedValueOnce(OK).mockImplementation(async () => {
      takeOver()
      return { lost: true, stopRequested: false }
    })

    await run()

    expect(calls).toHaveLength(1)
    expect(prepareWriteAction).toHaveBeenCalledTimes(1)
    const [msg] = assistants()
    expect(msg).toMatchObject({ status: 'error', error: TAKEOVER_ERROR, stopReason: null })
    expect(msg.actions).toBeUndefined()
    expect(msg.toolResultsDraft).toBeUndefined()
    expect(toolResultsMsgs()).toHaveLength(0)
    expect(eventNames()).not.toContain('approval')
    expectRunEnded('stopped')
  })

  it('ההודעה נסגרה בידי ריצה אחרת אחרי בדיקת הנעילה: העדכון המותנה לא דורס, ואין tool_results', async () => {
    const { calls } = setup([readTool(), response({ blocks: [{ text: 'לא יגיע' }] })])
    heartbeat.mockResolvedValueOnce(OK).mockImplementationOnce(async () => {
      takeOver() // הנעילה נלקחה ממש אחרי שה-heartbeat הצליח
      return OK
    })

    await run()

    expect(calls).toHaveLength(1)
    const [msg] = assistants()
    expect(msg).toMatchObject({ status: 'error', error: TAKEOVER_ERROR, stopReason: null })
    expect(toolResultsMsgs()).toHaveLength(0)
    const finalUpdate = h.db.ops.find(([c, op, f]) => c === 'messages' && op === 'findOneAndUpdate' && f._id === msg._id)
    expect(finalUpdate[2]).toEqual({ _id: msg._id, status: 'streaming' })
    // לדפדפן מתפרסם המצב השמור בפועל
    expect(eventsOf('message').at(-1).message).toMatchObject({ id: msg._id, status: 'error', error: TAKEOVER_ERROR })
    expectRunEnded('stopped')
  })

  it('בקשת עצירה בזמן הכלים: מפסיקים לחכות, התשובה נשמרת כ-stopped בלי תוצאות, ואין קריאה נוספת', async () => {
    const { calls } = setup([readTool(), response({ blocks: [{ text: 'לא יגיע' }] })])
    const { started, gate } = slowTool()
    heartbeat.mockResolvedValueOnce(OK).mockResolvedValue({ lost: false, stopRequested: true })

    const p = run()
    await started.promise
    await vi.advanceTimersByTimeAsync(20_000)
    await p

    expect(calls).toHaveLength(1)
    expect(toolResultsMsgs()).toHaveLength(0)
    const [msg] = assistants()
    expect(msg).toMatchObject({ status: 'stopped', stopReason: 'tool_use', text: 'בודק.' })
    expect(msg.content.map((b) => b.type)).toEqual(['text', 'tool_use'])
    expect(msg.usage.costUsd).toBeGreaterThan(0)
    expect(eventsOf('message').at(-1).message).toMatchObject({ id: msg._id, status: 'stopped' })
    expect(maybeGenerateTitle).not.toHaveBeenCalled()
    expectRunEnded('stopped')

    const opsBefore = h.db.ops.length
    gate.resolve()
    await flush()
    await flush()
    expect(h.db.ops.length).toBe(opsBefore)
  })
})

// ===== שגיאות API =====

describe('runAgentTurn — שגיאת API באמצע ההזרמה', () => {
  it.each([
    ['RateLimitError (429)', () => apiError(429, 'Number of request tokens has exceeded your per-minute rate limit', 'rate_limit_error'), 'יש עומס על חשבון ה-API כרגע. אפשר לנסות שוב בעוד דקה.'],
    ['InternalServerError (500)', () => apiError(500, 'Internal server error'), 'שירות ה-AI עמוס או לא זמין כרגע. אפשר לנסות שוב בעוד כמה רגעים.'],
    ['OverloadedError (529)', () => apiError(529, 'Overloaded', 'overloaded_error'), 'שירות ה-AI עמוס או לא זמין כרגע. אפשר לנסות שוב בעוד כמה רגעים.'],
  ])('%s: ההודעה נשמרת כשגיאה עם הטקסט החלקי וההודעה הידידותית', async (_label, makeErr, friendly) => {
    const err = makeErr()
    const { calls } = setup([response({ blocks: [{ text: 'התחלה' }, { step: { throw: err } }] })])
    await run()
    expect(calls).toHaveLength(1)
    const [msg] = assistants()
    expect(msg).toMatchObject({ status: 'error', error: friendly, text: 'התחלה' })
    expect(msg.content).toEqual([{ type: 'text', text: 'התחלה' }])
    expect(eventsOf('message').at(-1).message).toMatchObject({ id: msg._id, status: 'error', error: friendly })
    expect(eventsOf('error')).toEqual([{ message: friendly }])
    expect(eventNames().slice(-3)).toEqual(['message', 'error', 'done'])
    // הפרטים הטכניים לא יוצאים לדפדפן
    expect(JSON.stringify(events)).not.toContain('req_test')
    expect(maybeGenerateTitle).not.toHaveBeenCalled()
    expectRunEnded('error')
  })

  it('שגיאה לפני כל אירוע (למשל 401): הודעת שגיאה ריקה, בלי רישום צריכה', async () => {
    setup([[{ throw: apiError(401, 'invalid x-api-key', 'authentication_error') }]])
    await run()
    const [msg] = assistants()
    expect(msg).toMatchObject({ status: 'error', error: 'מפתח ה-API של Anthropic אינו תקין. מנהל המערכת צריך לעדכן אותו במסך הניהול.', content: [], text: '' })
    expect(recordUsage).not.toHaveBeenCalled()
    expectRunEnded('error')
  })

  it('הצריכה החלקית נרשמת גם בשגיאה, ונשמרת על ההודעה כולל העלות', async () => {
    setup([response({ blocks: [{ text: 'abcdefghi' }, { step: { throw: apiError(500, 'boom') } }], usage: { input_tokens: 1000 } })])
    await run()
    const [msg] = assistants()
    // Opus 5.5: 1000×4 + 1×20 = 4020 למיליון (אסימון הפלט הראשון מ-message_start)
    expect(recordUsage).toHaveBeenCalledWith(expect.objectContaining({ messageId: msg._id, usage: expect.objectContaining({ inputTokens: 1000, outputTokens: 1 }), costUsd: 0.00402 }))
    expect(msg.usage).toEqual({ inputTokens: 1000, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 0, costUsd: 0.00402 })
  })
})

describe('friendlyError', () => {
  it.each([
    [401, 'invalid x-api-key', 'מפתח ה-API של Anthropic אינו תקין. מנהל המערכת צריך לעדכן אותו במסך הניהול.'],
    [402, 'Payment required', 'נגמרה יתרת הקרדיט בחשבון ה-API. מנהל המערכת צריך להטעין אותה.'],
    [400, 'Your credit balance is too low to access the Anthropic API.', 'נגמרה יתרת הקרדיט בחשבון ה-API. מנהל המערכת צריך להטעין אותה.'],
    [403, 'Your API key does not have permission', 'לחשבון ה-API אין הרשאה למודל או לפעולה הזו. כדאי לבחור מודל אחר או לפנות למנהל.'],
    [404, 'model: claude-x', 'המודל שנבחר אינו זמין בחשבון ה-API. כדאי לבחור מודל אחר.'],
    [429, 'rate limited', 'יש עומס על חשבון ה-API כרגע. אפשר לנסות שוב בעוד דקה.'],
    [500, 'Internal server error', 'שירות ה-AI עמוס או לא זמין כרגע. אפשר לנסות שוב בעוד כמה רגעים.'],
    [503, 'Service unavailable', 'שירות ה-AI עמוס או לא זמין כרגע. אפשר לנסות שוב בעוד כמה רגעים.'],
    [529, 'Overloaded', 'שירות ה-AI עמוס או לא זמין כרגע. אפשר לנסות שוב בעוד כמה רגעים.'],
    [400, 'prompt is too long: 1050000 tokens > 1000000 maximum', 'השיחה ארוכה מדי למודל. אפשר להתחיל שיחה חדשה או להסתעף מהודעה מוקדמת יותר.'],
    [400, 'input length and `max_tokens` exceed context limit', 'השיחה ארוכה מדי למודל. אפשר להתחיל שיחה חדשה או להסתעף מהודעה מוקדמת יותר.'],
    [400, 'context_management.edits.0: unknown edit type', 'הבקשה לשירות ה-AI נדחתה. אפשר לנסות שוב, ואם זה חוזר — לפנות למנהל.'],
    [400, 'messages: text content blocks must be non-empty', 'הבקשה לשירות ה-AI נדחתה. אפשר לנסות שוב, ואם זה חוזר — לפנות למנהל.'],
    [413, 'Request too large', 'אירעה שגיאה בקבלת התשובה. אפשר לנסות שוב.'],
  ])('HTTP %i (%s)', (status, message, expected) => {
    const err = apiError(status, message)
    expect(err).toBeInstanceOf(Anthropic.APIError)
    expect(err.status).toBe(status)
    expect(friendlyError(err)).toBe(expected)
  })

  it('המחלקות הנכונות נבנות לכל סטטוס (כמו ב-SDK)', () => {
    expect(apiError(401, 'x')).toBeInstanceOf(Anthropic.AuthenticationError)
    expect(apiError(403, 'x')).toBeInstanceOf(Anthropic.PermissionDeniedError)
    expect(apiError(404, 'x')).toBeInstanceOf(Anthropic.NotFoundError)
    expect(apiError(429, 'x')).toBeInstanceOf(Anthropic.RateLimitError)
    expect(apiError(400, 'x')).toBeInstanceOf(Anthropic.BadRequestError)
    expect(apiError(529, 'x')).toBeInstanceOf(Anthropic.InternalServerError)
    expect(new Anthropic.RateLimitError(429, { type: 'error', error: { type: 'rate_limit_error', message: 'x' } }, undefined, new Headers())).toBeInstanceOf(Anthropic.APIError)
  })

  it('שגיאת חיבור ו-timeout', () => {
    const conn = new Anthropic.APIConnectionError({ message: 'Connection error.', cause: new Error('ECONNRESET') })
    expect(friendlyError(conn)).toBe('אין חיבור לשירות ה-AI. אפשר לנסות שוב.')
    expect(friendlyError(new Anthropic.APIConnectionTimeoutError())).toBe('אין חיבור לשירות ה-AI. אפשר לנסות שוב.')
  })

  it.each([
    ['overloaded_error', 'שירות ה-AI עמוס או לא זמין כרגע. אפשר לנסות שוב בעוד כמה רגעים.'],
    ['api_error', 'שירות ה-AI עמוס או לא זמין כרגע. אפשר לנסות שוב בעוד כמה רגעים.'],
    ['rate_limit_error', 'יש עומס על חשבון ה-API כרגע. אפשר לנסות שוב בעוד דקה.'],
    ['invalid_request_error', 'אירעה שגיאה בקבלת התשובה. אפשר לנסות שוב.'],
  ])('שגיאה באמצע הזרם (APIError בלי status, type=%s)', (type, expected) => {
    // כך ה-SDK בונה שגיאה מאירוע error ב-SSE (core/streaming.js)
    const body = { type: 'error', error: { type, message: 'mid-stream' } }
    const err = new Anthropic.APIError(undefined, body, undefined, new Headers(), type)
    expect(err.status).toBeUndefined()
    expect(err.type).toBe(type)
    expect(friendlyError(err)).toBe(expected)
  })

  it('שגיאה כללית / לא-API', () => {
    expect(friendlyError(new Error('something'))).toBe('אירעה שגיאה בקבלת התשובה. אפשר לנסות שוב.')
    expect(friendlyError(undefined)).toBe('אירעה שגיאה בקבלת התשובה. אפשר לנסות שוב.')
  })
})

// ===== סיבות עצירה =====

describe('runAgentTurn — pause_turn / max_tokens / refusal', () => {
  it('pause_turn: קריאה נוספת בלי הודעת משתמש חדשה, עם התוכן שנעצר בסוף ההיסטוריה', async () => {
    const { calls } = setup([
      response({ blocks: [{ text: 'מחפש...' }, { serverTool: { id: 'srv_1', name: 'web_search', input: { query: 'x' } } }], stop: 'pause_turn' }),
      response({ blocks: [{ text: 'מצאתי.' }] }),
    ])
    await run()
    expect(calls).toHaveLength(2)
    const [first, second] = assistants()
    expect(first).toMatchObject({ status: 'complete', stopReason: 'pause_turn', error: null })
    expect(second).toMatchObject({ status: 'complete', stopReason: 'end_turn' })
    expect(toolResultsMsgs()).toHaveLength(0)
    expect(h.db.messages.filter((m) => m.kind === 'user')).toHaveLength(1)
    const msgs = calls[1].params.messages
    expect(msgs).toHaveLength(2)
    expect(msgs[1]).toEqual({ role: 'assistant', content: first.content })
    expect(getUserQuota).toHaveBeenCalledTimes(1)
    expect(maybeGenerateTitle).toHaveBeenCalledTimes(1)
    expectRunEnded('complete')
  })

  it.each([
    ['max_tokens', 'התשובה נקטעה כי הגיעה לאורך המרבי. אפשר לכתוב "המשך".'],
    ['refusal', 'המודל סירב להשיב על הבקשה הזו.'],
    ['model_context_window_exceeded', 'השיחה ארוכה מדי למודל. אפשר להתחיל שיחה חדשה או להסתעף מהודעה מוקדמת יותר.'],
  ])('%s: ההודעה הושלמה עם הערה בעברית, done complete', async (reason, note) => {
    const { calls } = setup([response({ blocks: [{ text: 'חלק מהתשובה' }], stop: reason })])
    await run()
    expect(calls).toHaveLength(1)
    const [msg] = assistants()
    expect(msg).toMatchObject({ status: 'complete', stopReason: reason, error: note, text: 'חלק מהתשובה' })
    expect(eventsOf('message').at(-1).message).toMatchObject({ status: 'complete', error: note, stopReason: reason })
    // הערה על ההודעה, לא שגיאת ריצה
    expect(eventNames()).not.toContain('error')
    expect(maybeGenerateTitle).toHaveBeenCalledTimes(1)
    expectRunEnded('complete')
  })
})

// ===== מכסות והגדרות חסרות =====

describe('runAgentTurn — מכסות והגדרות חסרות', () => {
  const toolThenAnswer = () => [response({ blocks: [{ tool: { id: 't1', name: 'github_list_repos', input: {} } }], stop: 'tool_use' }), response({ blocks: [{ text: 'לא יגיע' }] })]

  it('מכסת המשתמש נוצלה בין סבבים: הודעת חסימה, done error, בלי קריאה נוספת', async () => {
    githubConfigured.mockReturnValue(true)
    const { calls } = setup(toolThenAnswer())
    getUserQuota.mockResolvedValue({ exceeded: 'blocked' })
    await run()
    expect(calls).toHaveLength(1)
    const last = assistants().at(-1)
    const blockedMsg = 'השימוש שלך ב-AI הושבת על ידי מנהל. לפרטים — פנה למנהלים.'
    expect(last).toMatchObject({ kind: 'assistant', status: 'error', error: blockedMsg, content: [], text: '', runId: RUN, userId: USER.id, userName: USER.name })
    expect(eventsOf('message').at(-1).message).toMatchObject({ id: last._id, status: 'error', error: blockedMsg })
    expect(eventsOf('error')).toEqual([{ message: blockedMsg }])
    expect(maybeGenerateTitle).not.toHaveBeenCalled()
    expectRunEnded('error')
  })

  it('מכסת חמש השעות: ההודעה כוללת מתי תתאפס', async () => {
    githubConfigured.mockReturnValue(true)
    setup(toolThenAnswer())
    getUserQuota.mockResolvedValue({ exceeded: 'session', session: { resetsAt: new Date(Date.now() + 2 * 60 * 60_000 + 30 * 60_000) } })
    await run()
    expect(assistants().at(-1).error).toMatch(/^ניצלת את המכסה של חמש השעות\. /)
    expectRunEnded('error')
  })

  it('תקרת ההוצאה החודשית נוצלה בין סבבים', async () => {
    githubConfigured.mockReturnValue(true)
    const { calls } = setup(toolThenAnswer())
    getMonthlySpend.mockResolvedValue({ exceeded: true, spentUsd: 101, budgetUsd: 100 })
    await run()
    expect(calls).toHaveLength(1)
    expect(assistants().at(-1).error).toBe('תקרת ההוצאה החודשית של מערכת ה-AI נוצלה. התשובה נעצרה; מנהל המערכת יכול להגדיל את התקרה.')
    expectRunEnded('error')
  })

  it('אין מפתח API (אין לקוח): הודעת שגיאה בעברית, done error, הנעילה משתחררת', async () => {
    setup([])
    getAnthropicClient.mockReturnValue(null)
    await run()
    const [msg] = assistants()
    const error = 'מפתח ה-API של Anthropic עוד לא הוגדר. מנהל המערכת צריך להזין אותו במסך הניהול.'
    expect(msg).toMatchObject({ status: 'error', error, content: [] })
    expect(eventNames()).toEqual(['run', 'message', 'error', 'done'])
    expect(eventsOf('error')).toEqual([{ message: error }])
    expect(heartbeat).not.toHaveBeenCalled()
    expectRunEnded('error')
  })

  it('אין מודל מופעל: הודעת שגיאה בעברית, done error, הנעילה משתחררת', async () => {
    const { client } = setup([], { settingsOverride: { models: BUILTIN_MODELS.map((m) => ({ id: m.id, enabled: false })) } })
    await run()
    expect(client.beta.messages.stream).not.toHaveBeenCalled()
    expect(assistants()[0]).toMatchObject({ status: 'error', error: 'אין מודל פעיל. מנהל המערכת צריך להפעיל מודל במסך הניהול.' })
    expectRunEnded('error')
  })
})

// ===== שגיאה פנימית =====

describe('runAgentTurn — שגיאה פנימית', () => {
  it('עדכון DB שנכשל אחרי ההזרמה: ההודעה שנשארה בכתיבה נסגרת כשגיאה, הנעילה משתחררת, done נשלח', async () => {
    setup([response({ blocks: [{ text: 'תשובה' }] })])
    // הודעה "בכתיבה" של ריצה אחרת — לא נוגעים בה
    h.db.messages.push({ _id: 'other', conversationId: CONV, seq: 50, kind: 'assistant', status: 'streaming', runId: 'run-other', text: '' })
    const realUpdateOne = h.AiConversation.updateOne
    vi.spyOn(h.AiConversation, 'updateOne').mockImplementation(async (filter, update) => {
      if (update.$set && 'lastModel' in update.$set) throw new Error('db write failed')
      return realUpdateOne(filter, update)
    })

    await run()

    const mine = assistants().find((m) => m.runId === RUN)
    expect(mine).toMatchObject({ status: 'error', error: INTERNAL_ERROR })
    expect(h.db.messages.find((m) => m._id === 'other').status).toBe('streaming')
    // המצב הסופי מתפרסם לדפדפן של השולח (לפני אירוע השגיאה), ורק על ההודעה של הריצה הזו
    const closedEvents = eventsOf('message').filter((d) => d.message.status === 'error')
    expect(closedEvents.map((d) => d.message.id)).toEqual([String(mine._id)])
    expect(closedEvents[0].message.error).toBe(INTERNAL_ERROR)
    expect(eventNames().slice(-3)).toEqual(['message', 'error', 'done'])
    expect(eventsOf('error')).toEqual([{ message: INTERNAL_ERROR }])
    expect(maybeGenerateTitle).not.toHaveBeenCalled()
    expect(errorSpy).toHaveBeenCalledWith('[ai] run failed:', 'db write failed')
    expectRunEnded('error')
  })

  it('getAiSettings שזורק: done error והנעילה משתחררת, גם כשסגירת ההודעות נכשלת', async () => {
    setup([])
    getAiSettings.mockRejectedValue(new Error('no db'))
    vi.spyOn(h.AiMessage, 'find').mockImplementationOnce(() => {
      throw new Error('still no db')
    })
    await run()
    expect(eventNames()).toEqual(['run', 'error', 'done'])
    expectRunEnded('error')
  })

  it('שחרור נעילה שנכשל לא מונע את done', async () => {
    setup([response({ blocks: [{ text: 'א' }] })])
    releaseRun.mockRejectedValue(new Error('db gone'))
    await run()
    expect(events.at(-1)).toEqual({ runId: RUN, event: 'done', data: { status: 'complete' } })
  })
})

// ===== נאמנות מול ה-SDK האמיתי =====

/**
 * fetch מדומה שמחזיר זרם SSE של ה-API: כך רצים BetaMessageStream, הבנייה של הבקשה (betas → כותרת)
 * ובניית השגיאות של ה-SDK עצמו — בדיקה שהזרם המדומה למעלה נאמן להתנהגות האמיתית.
 * hang — הזרם לא נסגר אחרי האירועים, ונכשל רק כשהבקשה מבוטלת (abort).
 */
function sseFetch(rawEvents, { hang = false, status = 200, errorBody = null, trailer = '' } = {}) {
  const requests = []
  const fetch = vi.fn(async (url, init) => {
    requests.push({ url: String(url), headers: new Headers(init.headers), body: JSON.parse(init.body) })
    if (status !== 200) {
      return new Response(JSON.stringify(errorBody), { status, headers: { 'content-type': 'application/json', 'request-id': 'req_http' } })
    }
    const enc = new TextEncoder()
    const body = new ReadableStream({
      start(controller) {
        for (const e of rawEvents) controller.enqueue(enc.encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`))
        if (trailer) controller.enqueue(enc.encode(trailer))
        if (!hang) {
          controller.close()
          return
        }
        init.signal?.addEventListener('abort', () => controller.error(new DOMException('This operation was aborted', 'AbortError')))
      },
    })
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream', 'request-id': 'req_sse' } })
  })
  return { fetch, requests }
}

function realClient(fetch) {
  return new Anthropic({ apiKey: 'sk-ant-test', fetch, maxRetries: 0 })
}

describe('runAgentTurn — מול BetaMessageStream האמיתי (fetch מדומה)', () => {
  it('תשובה רגילה: betas נשלחים ככותרת anthropic-beta, האירועים והשמירה כמו מול הזרם המדומה', async () => {
    setup([])
    const { fetch, requests } = sseFetch(response({ blocks: [{ thinking: ['חושב'] }, { text: ['שלום', ' עולם'] }], container: { id: 'cont_r', expires_at: '2026-12-22T12:00:00Z' } }))
    getAnthropicClient.mockReturnValue(realClient(fetch))

    await run()

    expect(requests).toHaveLength(1)
    const req = requests[0]
    expect(req.url).toBe('https://api.anthropic.com/v1/messages')
    expect(req.headers.get('anthropic-beta')).toBe('compact-2026-01-12,server-side-fallback-2026-07-01')
    expect(req.body).not.toHaveProperty('betas')
    expect(req.body).toMatchObject({ model: OPUS, max_tokens: 64000, stream: true, fallbacks: 'default', cache_control: { type: 'ephemeral' }, thinking: { type: 'adaptive', display: 'summarized' } })

    const [msg] = assistants()
    expect(eventNames()).toEqual(['run', 'message', 'thinking', 'text', 'text', 'message', 'done'])
    expect(msg).toMatchObject({ status: 'complete', text: 'שלום עולם', stopReason: 'end_turn' })
    expect(msg.content).toEqual([
      { type: 'thinking', thinking: 'חושב', signature: 'sig123' },
      { type: 'text', text: 'שלום עולם', citations: null },
    ])
    expect(conversation().container).toEqual({ id: 'cont_r', expiresAt: new Date('2026-12-22T12:00:00Z') })
    expectRunEnded('complete')
  })

  it('כלי: הקלט שמוזרם ב-input_json_delta נשמר כאובייקט נקי, ואירוע tool עם התיאור', async () => {
    githubConfigured.mockReturnValue(true)
    setup([])
    const input = { repo: 'otzaria', path: 'docs/a.md' }
    const first = sseFetch(response({ blocks: [{ tool: { id: 'toolu_r', name: 'github_read_file', input } }], stop: 'tool_use' }))
    const second = sseFetch(response({ blocks: [{ text: 'סיימתי' }] }))
    const fetch = vi.fn((...args) => (fetch.mock.calls.length === 1 ? first.fetch(...args) : second.fetch(...args)))
    getAnthropicClient.mockReturnValue(realClient(fetch))

    await run()

    expect(assistants()[0].content).toEqual([{ type: 'tool_use', id: 'toolu_r', name: 'github_read_file', input }])
    expect(eventsOf('tool')[0].tool).toEqual({ id: 'toolu_r', name: 'github_read_file', icon: 'description', label: 'קריאת otzaria/docs/a.md', server: false })
    expect(runReadTool).toHaveBeenCalledWith('github_read_file', input, settings)
    expect(second.requests[0].body.messages.at(-1)).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_r', content: 'ok' }] })
    expectRunEnded('complete')
  })

  it('עצירה באמצע: abort() של ה-SDK מסתיים ב-APIUserAbortError והתשובה נשמרת כ-stopped', async () => {
    setup([])
    const head = response({ blocks: [{ text: 'חלק' }] }).slice(0, 3) // message_start + התחלת בלוק + delta
    const { fetch } = sseFetch(head, { hang: true })
    getAnthropicClient.mockReturnValue(realClient(fetch))
    heartbeat.mockResolvedValueOnce({ lost: false, stopRequested: false }).mockResolvedValue({ lost: false, stopRequested: true })

    // טיימרים אמיתיים: העצירה מתגלה ב-heartbeat של שמירת הביניים השנייה (~1.4 שניות)
    await run()

    const [msg] = assistants()
    expect(msg).toMatchObject({ status: 'stopped', text: 'חלק', error: null })
    expect(msg.content).toEqual([{ type: 'text', text: 'חלק' }])
    expect(eventNames()).not.toContain('error')
    expectRunEnded('stopped')
  }, 10_000)

  it('שגיאת HTTP בפתיחת הזרם (429): RateLimitError של ה-SDK → ההודעה הידידותית', async () => {
    setup([])
    const { fetch } = sseFetch([], { status: 429, errorBody: { type: 'error', error: { type: 'rate_limit_error', message: 'Rate limited' } } })
    getAnthropicClient.mockReturnValue(realClient(fetch))
    await run()
    expect(assistants()[0]).toMatchObject({ status: 'error', error: 'יש עומס על חשבון ה-API כרגע. אפשר לנסות שוב בעוד דקה.', content: [] })
    expectRunEnded('error')
  })

  it('אירוע error באמצע הזרם (overloaded_error): ה-SDK זורק APIError בלי status — עדיין "השירות עמוס"', async () => {
    setup([])
    const head = response({ blocks: [{ text: 'חלק' }] }).slice(0, 3)
    const errorEvent = `event: error\ndata: ${JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } })}\n\n`
    const { fetch } = sseFetch(head, { trailer: errorEvent })
    getAnthropicClient.mockReturnValue(realClient(fetch))
    await run()
    const [msg] = assistants()
    expect(msg).toMatchObject({ status: 'error', error: 'שירות ה-AI עמוס או לא זמין כרגע. אפשר לנסות שוב בעוד כמה רגעים.', text: 'חלק' })
    expectRunEnded('error')
  })
})
