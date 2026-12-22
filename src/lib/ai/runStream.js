/**
 * זרם SSE לתשובה של ראוט (messages / actions / events). תלוי רק במודולים טהורים (runStream.test.mjs).
 *
 * - send(event, data) — אירוע; אחרי שהזרם נסגר (הדפדפן התנתק) — לא עושה כלום.
 * - attachRun(runId) — מצטרף לאירועי ריצה בתהליך: נרשם למאזין ומיד (באותו tick) משדר את ההיסטוריה שכבר
 *   פורסמה, כך שאין אירוע שהולך לאיבוד ואין כפילות. אחרי 'done' הזרם נסגר.
 * - ניתוק של הדפדפן (signal / cancel) רק מסיר את המאזין — הריצה עצמה ממשיכה בשרת.
 * - ": ping" כל pingMs שומר על החיבור פתוח מאחורי פרוקסי.
 */
import { encodeSse, SSE_PING } from './sse.js'
import { runEmitter } from './runRegistry.js'

export const PING_MS = 15_000

/**
 * @param {{ signal?: AbortSignal|null, pingMs?: number, emitterFor?: (runId: string) => import('events').EventEmitter & { history: any[] } }} [opts]
 */
export function createEventStream({ signal = null, pingMs = PING_MS, emitterFor = runEmitter } = {}) {
  /** @type {ReadableStreamDefaultController<Uint8Array>} */
  let controller
  let closed = false
  /** @type {ReturnType<typeof setInterval>|null} */
  let ping = null
  /** @type {Array<() => void>} */
  const cleanups = []

  const cleanup = () => {
    if (ping) clearInterval(ping)
    ping = null
    while (cleanups.length) {
      try {
        cleanups.pop()()
      } catch {
        /* ניקוי בלבד */
      }
    }
  }

  const write = (bytes) => {
    if (closed) return false
    try {
      controller.enqueue(bytes)
      return true
    } catch {
      // הזרם נסגר מהצד השני
      closed = true
      cleanup()
      return false
    }
  }

  const close = () => {
    if (closed) return
    closed = true
    cleanup()
    try {
      controller.close()
    } catch {
      /* כבר נסגר */
    }
  }

  const stream = new ReadableStream({
    start(c) {
      controller = c
      ping = setInterval(() => write(SSE_PING), pingMs)
    },
    cancel() {
      closed = true
      cleanup()
    },
  })

  if (signal) {
    if (signal.aborted) close()
    else {
      const onAbort = () => close()
      signal.addEventListener('abort', onAbort, { once: true })
      cleanups.push(() => signal.removeEventListener('abort', onAbort))
    }
  }

  /** @param {string} event @param {unknown} data */
  const send = (event, data) => write(encodeSse(event, data))

  /** @param {string} runId */
  const attachRun = (runId) => {
    if (closed) return
    const emitter = emitterFor(runId)
    const onEvent = (event, data) => {
      send(event, data)
      if (event === 'done') close()
    }
    emitter.on('event', onEvent)
    cleanups.push(() => emitter.off('event', onEvent))
    // ההיסטוריה עד עכשיו — באותו tick של ההרשמה, ולכן בלי פער ובלי כפילות מול האירועים החיים
    for (const [event, data] of [...emitter.history]) {
      if (closed) break
      onEvent(event, data)
    }
  }

  return { stream, send, close, attachRun, isClosed: () => closed }
}
