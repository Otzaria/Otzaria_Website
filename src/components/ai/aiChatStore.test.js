import { describe, expect, it, vi } from 'vitest'
import { createAiChatStore, NEW_CHAT } from './aiChatStore'

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })

/** זרם SSE שנשלט מהטסט: push(event, data) / close() */
function controlledSse() {
  const enc = new TextEncoder()
  let ctrl
  const body = new ReadableStream({
    start(c) {
      ctrl = c
    },
  })
  return {
    response: new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    push: (event, data) => ctrl.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)),
    close: () => ctrl.close(),
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

const conv = (id, over = {}) => ({ id, title: 'שיחה חדשה', titleSource: 'pending', messageCount: 0, lastMessageAt: '2026-12-22T10:00:00.000Z', updatedAt: '2026-12-22T10:00:00.000Z', activeRun: null, ...over })

class FakeEventSource {
  static instances = []
  constructor(url) {
    this.url = url
    this.listeners = {}
    this.closed = false
    FakeEventSource.instances.push(this)
  }
  addEventListener(type, fn) {
    ;(this.listeners[type] ||= []).push(fn)
  }
  emit(type, data) {
    for (const fn of this.listeners[type] || []) fn({ data: JSON.stringify(data) })
  }
  close() {
    this.closed = true
  }
}

describe('aiChatStore — שליחה בשיחה חדשה', () => {
  it('יוצר שיחה, שולח, מזרים טקסט ומסיים בטעינה שקטה', async () => {
    const sse = controlledSse()
    const fetchImpl = vi.fn(async (url, init) => {
      if (url === '/api/ai/conversations' && init.method === 'POST') return json({ conversation: conv('c1') }, 201)
      if (url === '/api/ai/conversations/c1/messages') return sse.response
      if (url === '/api/ai/conversations/c1') return json({ conversation: conv('c1', { messageCount: 2 }), messages: [], forks: [] })
      if (url.startsWith('/api/ai/conversations?') || url === '/api/ai/conversations') return json({ conversations: [], nextCursor: null })
      throw new Error(`unexpected ${url}`)
    })
    const store = createAiChatStore({ viewerName: 'דנה', fetchImpl, EventSourceImpl: null })
    const result = await store.send(null, { text: 'שלום', attachmentIds: [], model: 'm1' })
    expect(result).toEqual({ ok: true, conversationId: 'c1' })
    const body = JSON.parse(fetchImpl.mock.calls[1][1].body)
    expect(body).toMatchObject({ text: 'שלום', attachments: [], model: 'm1' })
    expect(body.clientRequestId).toBeTruthy()
    expect(store.getThread('c1').pendingUser).toMatchObject({ text: 'שלום', userName: 'דנה' })
    expect(store.getThread('c1').request).toBe('streaming')
    expect(store.getThread(NEW_CHAT).request).toBe('idle')

    sse.push('accepted', { conversation: conv('c1', { messageCount: 1 }), userMessage: { id: 'u1', seq: 1, kind: 'user', text: 'שלום', userName: 'דנה', updatedAt: '2026-12-22T10:00:01.000Z' } })
    sse.push('message', { message: { id: 'a1', seq: 2, kind: 'assistant', status: 'streaming', text: '', tools: [], updatedAt: '2026-12-22T10:00:02.000Z' } })
    sse.push('text', { messageId: 'a1', delta: 'שלום ' })
    sse.push('text', { messageId: 'a1', delta: 'לך' })
    await flush()
    await flush()
    const t = store.getThread('c1')
    expect(t.pendingUser).toBeNull()
    expect(t.messages.map((m) => m.id)).toEqual(['u1', 'a1'])
    expect(t.messages[1].text).toBe('שלום לך')

    sse.push('done', { status: 'complete' })
    sse.close()
    await flush()
    await flush()
    expect(store.getThread('c1').request).toBe('idle')
    expect(fetchImpl.mock.calls.some(([u]) => u === '/api/ai/conversations/c1')).toBe(true)
  })

  it('409 busy — שגיאה במסך החדש, והשיחה שנוצרה משמשת בניסיון הבא', async () => {
    let creates = 0
    const fetchImpl = vi.fn(async (url, init) => {
      if (url === '/api/ai/conversations' && init.method === 'POST') {
        creates += 1
        return json({ conversation: conv('c1') }, 201)
      }
      if (url === '/api/ai/conversations/c1/messages') return json({ code: 'quota', quota: { message: 'המכסה נוצלה' } }, 429)
      throw new Error(url)
    })
    const store = createAiChatStore({ viewerName: 'דנה', fetchImpl, EventSourceImpl: null })
    expect(await store.send(null, { text: 'x' })).toEqual({ ok: false, conversationId: null })
    expect(store.getThread(NEW_CHAT).requestError).toMatchObject({ kind: 'quota', text: 'המכסה נוצלה' })
    expect(store.getThread('c1').pendingUser).toBeNull()
    await store.send(null, { text: 'x' })
    expect(creates).toBe(1)
  })

  it('חיבור שנפל — אותו clientRequestId בניסיון זהה; duplicate נחשב הצלחה', async () => {
    const bodies = []
    let call = 0
    const fetchImpl = vi.fn(async (url, init) => {
      if (url === '/api/ai/conversations/c1/messages') {
        bodies.push(JSON.parse(init.body))
        call += 1
        if (call === 1) throw new TypeError('network')
        return json({ code: 'duplicate' }, 409)
      }
      if (url === '/api/ai/conversations/c1') return json({ conversation: conv('c1'), messages: [], forks: [] })
      throw new Error(url)
    })
    const store = createAiChatStore({ viewerName: 'דנה', fetchImpl, EventSourceImpl: null })
    expect((await store.send('c1', { text: 'x' })).ok).toBe(false)
    expect(store.getThread('c1').requestError.kind).toBe('error')
    expect((await store.send('c1', { text: 'x' })).ok).toBe(true)
    expect(bodies[0].clientRequestId).toBe(bodies[1].clientRequestId)
  })

  it('לא שולח פעמיים בזמן שבקשה באוויר', async () => {
    let resolve
    const fetchImpl = vi.fn(() => new Promise((r) => (resolve = r)))
    const store = createAiChatStore({ fetchImpl, EventSourceImpl: null })
    const first = store.send('c1', { text: 'x' })
    expect(await store.send('c1', { text: 'x' })).toEqual({ ok: false, conversationId: 'c1' })
    resolve(json({ code: 'busy', holder: { userName: 'יוסי' } }, 409))
    await first
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(store.getThread('c1').requestError).toMatchObject({ kind: 'busy' })
  })
})

describe('aiChatStore — זרם הצופים', () => {
  it('מתחבר עם since, מאחד הודעות, ומתחבר מחדש עם סמן מעודכן אחרי שגיאה', async () => {
    FakeEventSource.instances = []
    const timers = []
    const fetchImpl = vi.fn(async () => json({ conversation: conv('c1'), messages: [{ id: 'u1', seq: 1, kind: 'user', text: 'x', updatedAt: '2026-12-22T10:00:05.000Z' }], forks: [] }))
    const store = createAiChatStore({ fetchImpl, EventSourceImpl: FakeEventSource, setTimeoutImpl: (fn, ms) => timers.push({ fn, ms }) && timers.length, clearTimeoutImpl: () => {} })
    await store.loadThread('c1')
    const release = store.retainFeed('c1')
    const es = FakeEventSource.instances[0]
    expect(es.url).toBe('/api/ai/conversations/c1/events?since=2026-12-22T10%3A00%3A05.000Z')

    es.emit('message', { message: { id: 'a1', seq: 2, kind: 'assistant', status: 'streaming', text: 'חלקי', updatedAt: '2026-12-22T10:00:07.000Z' } })
    es.emit('conversation', { conversation: conv('c1', { title: 'כותרת', updatedAt: '2026-12-22T10:00:08.000Z' }) })
    expect(store.getThread('c1').messages[1].text).toBe('חלקי')
    expect(store.getThread('c1').conversation.title).toBe('כותרת')

    es.onerror()
    expect(es.closed).toBe(true)
    expect(timers[0].ms).toBe(1000)
    timers[0].fn()
    expect(FakeEventSource.instances[1].url).toContain(encodeURIComponent('2026-12-22T10:00:07.000Z'))

    // מנוי נוסף לא פותח חיבור שני; שחרור אחרון סוגר
    const release2 = store.retainFeed('c1')
    expect(FakeEventSource.instances).toHaveLength(2)
    release()
    expect(FakeEventSource.instances[1].closed).toBe(false)
    release2()
    expect(FakeEventSource.instances[1].closed).toBe(true)
  })
})

describe('aiChatStore — רשימה, שינוי שם והסתעפות', () => {
  it('חיפוש חדש בזמן טעינת עמוד נוסף לא משאיר את הדפדוף חסום ולא מכניס תוצאות מהחיפוש הישן', async () => {
    let resolveOldPage
    const fetchImpl = vi.fn(async (url) => {
      if (url === '/api/ai/conversations') return json({ conversations: [conv('old')], nextCursor: 'old-next' })
      if (url === '/api/ai/conversations?cursor=old-next') return new Promise((resolve) => { resolveOldPage = resolve })
      if (url === '/api/ai/conversations?q=new') return json({ conversations: [conv('new')], nextCursor: 'new-next' })
      if (url === '/api/ai/conversations?q=new&cursor=new-next') return json({ conversations: [conv('new-page')], nextCursor: null })
      throw new Error(url)
    })
    const store = createAiChatStore({ fetchImpl, EventSourceImpl: null })
    await store.loadList()
    const oldPage = store.loadMore()
    expect(store.getList().loadingMore).toBe(true)
    await store.loadList('new')
    resolveOldPage(json({ conversations: [conv('old-page')], nextCursor: null }))
    await oldPage
    expect(store.getList().loadingMore).toBe(false)
    await store.loadMore()
    expect(store.getList().items.map((c) => c.id).sort()).toEqual(['new', 'new-page'])
  })

  it('טעינה, עמוד נוסף ושינוי שם מעדכן את הרשימה', async () => {
    const c = (id, d, over = {}) => conv(id, { messageCount: 2, lastMessageAt: `2026-12-${d}T10:00:00.000Z`, updatedAt: `2026-12-${d}T10:00:00.000Z`, ...over })
    const fetchImpl = vi.fn(async (url, init) => {
      if (url === '/api/ai/conversations') return json({ conversations: [c('a', 20)], nextCursor: 'n1' })
      if (url === '/api/ai/conversations?cursor=n1') return json({ conversations: [c('b', 10)], nextCursor: null })
      if (url === '/api/ai/conversations/a' && init.method === 'PATCH') return json({ conversation: c('a', 20, { title: 'שם חדש', updatedAt: '2026-12-21T00:00:00.000Z' }) })
      throw new Error(url)
    })
    const store = createAiChatStore({ fetchImpl, EventSourceImpl: null })
    await store.loadList('')
    await store.loadMore()
    expect(store.getList().items.map((x) => x.id)).toEqual(['a', 'b'])
    expect(store.getList().nextCursor).toBeNull()
    await store.rename('a', 'שם חדש')
    expect(store.getList().items[0].title).toBe('שם חדש')
  })

  it('עריכה = הסתעפות inclusive:false ושליחה בשיחה החדשה', async () => {
    const sse = controlledSse()
    const fetchImpl = vi.fn(async (url, init) => {
      if (url === '/api/ai/conversations/c1/fork') return json({ conversation: conv('c2', { messageCount: 3 }) }, 201)
      if (url === '/api/ai/conversations/c1') return json({ conversation: conv('c1'), messages: [], forks: [] })
      if (url === '/api/ai/conversations/c2/messages') return sse.response
      throw new Error(`${url} ${init?.method}`)
    })
    const store = createAiChatStore({ fetchImpl, EventSourceImpl: null })
    const r = await store.editAndResend('c1', { messageId: 'u5', text: 'נוסח חדש' })
    expect(r).toMatchObject({ ok: true, conversationId: 'c2', sent: true })
    const forkCall = fetchImpl.mock.calls.find(([u]) => u === '/api/ai/conversations/c1/fork')
    expect(JSON.parse(forkCall[1].body)).toEqual({ messageId: 'u5', inclusive: false })
    sse.close()
  })
})
