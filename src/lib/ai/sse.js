/**
 * Server-Sent Events לצ'אט ה-AI — קידוד בשרת ופענוח בדפדפן. לוגיקה טהורה (sse.test.mjs).
 * פורמט: "event: <name>\ndata: <json>\n\n". שורת הערה ": ping" שומרת על החיבור פתוח מאחורי פרוקסי.
 */

const encoder = new TextEncoder()

/** @param {string} event @param {unknown} data */
export function encodeSse(event, data) {
  return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data ?? null)}\n\n`)
}

export const SSE_PING = encoder.encode(': ping\n\n')

export const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'private, no-store, no-transform',
  connection: 'keep-alive',
  // nginx: בלי באפר, כדי שכל אירוע יגיע מיד
  'x-accel-buffering': 'no',
}

/**
 * מפענח מצטבר: מקבל מקטעי טקסט ומפעיל onEvent(event, data) על כל אירוע שלם.
 * @param {(event: string, data: any) => void} onEvent
 */
export function createSseParser(onEvent) {
  let buffer = ''
  return {
    /** @param {string} chunk */
    push(chunk) {
      buffer += chunk.replace(/\r\n/g, '\n')
      let sep
      while ((sep = buffer.indexOf('\n\n')) >= 0) {
        const raw = buffer.slice(0, sep)
        buffer = buffer.slice(sep + 2)
        let event = 'message'
        const dataLines = []
        for (const line of raw.split('\n')) {
          if (!line || line.startsWith(':')) continue
          const colon = line.indexOf(':')
          const field = colon < 0 ? line : line.slice(0, colon)
          const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '')
          if (field === 'event') event = value
          else if (field === 'data') dataLines.push(value)
        }
        if (!dataLines.length) continue
        let data = dataLines.join('\n')
        try {
          data = JSON.parse(data)
        } catch {
          /* טקסט רגיל */
        }
        onEvent(event, data)
      }
    },
  }
}
