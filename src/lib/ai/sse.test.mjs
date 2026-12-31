import test from 'node:test'
import assert from 'node:assert/strict'
import { encodeSse, createSseParser, SSE_PING } from './sse.js'

const dec = new TextDecoder()

test('encode → parse: אירועים שלמים, מקטעים שבורים, ping מתעלם', () => {
  const events = []
  const p = createSseParser((e, d) => events.push([e, d]))
  const a = dec.decode(encodeSse('delta', { text: 'שלום' }))
  const b = dec.decode(encodeSse('done', { ok: true }))
  const all = a + dec.decode(SSE_PING) + b
  // מפוצל באמצע
  p.push(all.slice(0, 10))
  p.push(all.slice(10, 31))
  p.push(all.slice(31))
  assert.deepEqual(events, [['delta', { text: 'שלום' }], ['done', { ok: true }]])
})

test('parse: CRLF, data בכמה שורות, נתון שאינו JSON', () => {
  const events = []
  const p = createSseParser((e, d) => events.push([e, d]))
  p.push('event: x\r\ndata: a\r\ndata: b\r\n\r\n')
  p.push('data: {"n":1}\n\n')
  assert.deepEqual(events, [['x', 'a\nb'], ['message', { n: 1 }]])
})
