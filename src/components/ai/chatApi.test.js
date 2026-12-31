import { describe, expect, it, vi } from 'vitest'
import { apiJson, conversationUrl, errorText, newClientRequestId, postSse, readSseStream } from './chatApi'

function streamResponse(chunks, { status = 200, type = 'text/event-stream' } = {}) {
  const enc = new TextEncoder()
  const body = new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c))
      controller.close()
    },
  })
  return new Response(body, { status, headers: { 'content-type': type } })
}

describe('chatApi', () => {
  it('conversationUrl מקודד את המזהה', () => {
    expect(conversationUrl('a/b', '/stop')).toBe('/api/ai/conversations/a%2Fb/stop')
  })

  it('errorText מעדיף את הודעת השרת', () => {
    expect(errorText(400, { error: 'קלט שגוי' })).toBe('קלט שגוי')
    expect(errorText(404, null)).toMatch('לא נמצאה')
    expect(errorText(0, null)).toMatch('חיבור')
  })

  it('apiJson — הצלחה ושגיאה', async () => {
    const ok = vi.fn().mockResolvedValue(new Response(JSON.stringify({ a: 1 }), { status: 200 }))
    expect(await apiJson('/x', { fetchImpl: ok })).toMatchObject({ ok: true, data: { a: 1 } })
    const bad = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'לא' }), { status: 400 }))
    expect(await apiJson('/x', { method: 'POST', body: {}, fetchImpl: bad })).toMatchObject({ ok: false, status: 400, error: 'לא' })
    expect(bad.mock.calls[0][1]).toMatchObject({ method: 'POST', body: '{}' })
    const offline = vi.fn().mockRejectedValue(new TypeError('net'))
    expect(await apiJson('/x', { fetchImpl: offline })).toMatchObject({ ok: false, status: 0 })
  })

  it('readSseStream מפענח אירועים שנחתכו בין מקטעים', async () => {
    const events = []
    await readSseStream(streamResponse(['event: text\ndata: {"messageId":"a","de', 'lta":"שלום"}\n\n', ': ping\n\nevent: done\ndata: {"status":"complete"}\n\n']), (e, d) => events.push([e, d]))
    expect(events).toEqual([
      ['text', { messageId: 'a', delta: 'שלום' }],
      ['done', { status: 'complete' }],
    ])
  })

  it('postSse — זרם עם done', async () => {
    const events = []
    const fetchImpl = vi.fn().mockResolvedValue(streamResponse(['event: run\ndata: {"runId":"r"}\n\n', 'event: done\ndata: {"status":"complete"}\n\n']))
    const r = await postSse('/m', { text: 'x' }, { onEvent: (e) => events.push(e), fetchImpl })
    expect(r.ok).toBe(true)
    expect(await r.done).toEqual({ ended: 'done' })
    expect(events).toEqual(['run', 'done'])
  })

  it('postSse — זרם שנסגר בלי done', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(streamResponse(['event: run\ndata: {}\n\n']))
    const r = await postSse('/m', {}, { onEvent: () => {}, fetchImpl })
    expect(await r.done).toEqual({ ended: 'closed' })
  })

  it('postSse — שגיאת JSON לפני הזרם', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: 'busy', holder: { userName: 'דנה' } }), { status: 409, headers: { 'content-type': 'application/json' } }))
    const r = await postSse('/m', {}, { onEvent: () => {}, fetchImpl })
    expect(r).toMatchObject({ ok: false, status: 409, data: { code: 'busy' } })
  })

  it('postSse — אין חיבור', async () => {
    const r = await postSse('/m', {}, { onEvent: () => {}, fetchImpl: vi.fn().mockRejectedValue(new TypeError('x')) })
    expect(r).toMatchObject({ ok: false, status: 0 })
  })

  it('newClientRequestId ייחודי', () => {
    expect(newClientRequestId()).not.toBe(newClientRequestId())
  })
})
