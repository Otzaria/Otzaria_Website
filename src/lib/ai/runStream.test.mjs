import test from 'node:test'
import assert from 'node:assert/strict'
import { createEventStream } from './runStream.js'
import { publish, runEmitter } from './runRegistry.js'
import { createSseParser } from './sse.js'

async function readAll(stream) {
  const events = []
  const parser = createSseParser((e, d) => events.push([e, d]))
  const reader = stream.getReader()
  const dec = new TextDecoder()
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    parser.push(dec.decode(value, { stream: true }))
  }
  return events
}

test('הקדמה, היסטוריה שכבר פורסמה ואירועים חיים — לפי הסדר, בלי כפילות, ונסגר ב-done', async () => {
  const runId = `t-${Math.random()}`
  publish(runId, 'run', { runId })
  publish(runId, 'text', { delta: 'lost-before-attach' }) // text לא נשמר בהיסטוריה (רק לתצוגה חיה)
  publish(runId, 'message', { message: { id: 'm1' } })
  const s = createEventStream()
  s.send('accepted', { ok: 1 })
  s.attachRun(runId)
  publish(runId, 'text', { delta: 'live' })
  publish(runId, 'done', { status: 'complete' })
  publish(runId, 'text', { delta: 'after-done' })
  const events = await readAll(s.stream)
  assert.deepEqual(
    events.map(([e]) => e),
    ['accepted', 'run', 'message', 'text', 'done']
  )
  assert.equal(events[3][1].delta, 'live')
  assert.equal(s.isClosed(), true)
  assert.equal(runEmitter(runId).listenerCount('event'), 0)
})

test('ריצה שכבר הסתיימה: ההיסטוריה כוללת done והזרם נסגר מיד', async () => {
  const runId = `t-${Math.random()}`
  publish(runId, 'run', { runId })
  publish(runId, 'done', { status: 'error' })
  const s = createEventStream()
  s.attachRun(runId)
  const events = await readAll(s.stream)
  assert.deepEqual(events.map(([e]) => e), ['run', 'done'])
})

test('ניתוק הדפדפן מסיר את המאזין בלבד; send אחרי סגירה לא זורק', async () => {
  const runId = `t-${Math.random()}`
  const ac = new AbortController()
  const s = createEventStream({ signal: ac.signal })
  s.attachRun(runId)
  assert.equal(runEmitter(runId).listenerCount('event'), 1)
  ac.abort()
  assert.equal(s.isClosed(), true)
  assert.equal(runEmitter(runId).listenerCount('event'), 0)
  assert.equal(s.send('x', {}), false)
  publish(runId, 'done', { status: 'complete' })
})

test('ביטול הזרם מצד הקורא (cancel) מנקה את המאזין', async () => {
  const runId = `t-${Math.random()}`
  const s = createEventStream()
  s.attachRun(runId)
  await s.stream.cancel()
  assert.equal(s.isClosed(), true)
  assert.equal(runEmitter(runId).listenerCount('event'), 0)
  publish(runId, 'done', { status: 'complete' })
})

test('ping לפי המרווח', async () => {
  const s = createEventStream({ pingMs: 5 })
  const reader = s.stream.getReader()
  const { value } = await reader.read()
  assert.equal(new TextDecoder().decode(value), ': ping\n\n')
  s.close()
})
