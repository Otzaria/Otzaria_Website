/**
 * קריאות ה-API של צ'אט ה-AI מהדפדפן (החוזה: docs/ai-chat/API.md) — בקשות JSON וקריאת זרם SSE
 * מתשובת POST (EventSource לא יודע לשלוח POST, ולכן fetch + ReadableStream + createSseParser).
 * טסטים: chatApi.test.js.
 */
import { createSseParser } from '@/lib/ai/sse'

export const AI_API = '/api/ai'

export const conversationUrl = (id, suffix = '') => `${AI_API}/conversations/${encodeURIComponent(id)}${suffix}`

const OFFLINE_ERROR = 'אין חיבור לשרת. בדקו את החיבור ונסו שוב.'
const GENERIC_ERROR = 'אירעה שגיאה. נסו שוב.'

async function parseJson(res) {
  try {
    return await res.json()
  } catch {
    return null
  }
}

/** הודעת שגיאה בעברית מתשובת שגיאה של השרת */
export function errorText(status, data) {
  if (data && typeof data.error === 'string' && data.error) return data.error
  if (status === 401) return 'צריך להתחבר מחדש.'
  if (status === 403) return 'אין לך הרשאה לצ\'אט.'
  if (status === 404) return 'השיחה לא נמצאה.'
  if (status === 0) return OFFLINE_ERROR
  return GENERIC_ERROR
}

/**
 * בקשת JSON. לא זורקת: { ok, status, data, error }.
 * @param {string} url
 * @param {{ method?: string, body?: unknown, signal?: AbortSignal, fetchImpl?: typeof fetch }} [opts]
 */
export async function apiJson(url, { method = 'GET', body, signal, fetchImpl = fetch } = {}) {
  let res
  try {
    res = await fetchImpl(url, {
      method,
      cache: 'no-store',
      signal,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch (err) {
    if (err?.name === 'AbortError') throw err
    return { ok: false, status: 0, data: null, error: OFFLINE_ERROR }
  }
  const data = await parseJson(res)
  return res.ok ? { ok: true, status: res.status, data, error: null } : { ok: false, status: res.status, data, error: errorText(res.status, data) }
}

/**
 * קריאת זרם SSE מגוף תשובה עד סופו. onEvent(event, data) לכל אירוע.
 * @param {Response} res
 * @param {(event: string, data: any) => void} onEvent
 */
export async function readSseStream(res, onEvent) {
  const parser = createSseParser(onEvent)
  if (!res.body) {
    parser.push(await res.text())
    return
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      parser.push(decoder.decode(value, { stream: true }))
    }
    const rest = decoder.decode()
    if (rest) parser.push(rest)
  } finally {
    reader.releaseLock?.()
  }
}

/**
 * POST שמחזיר זרם SSE (messages / actions). שגיאה לפני פתיחת הזרם מגיעה כ-JSON רגיל.
 *  - { ok: false, status, data, error } — שגיאת JSON (400/404/409/429/503) או שאין חיבור (status 0).
 *  - { ok: true, done: Promise<{ ended: 'done'|'closed'|'failed' }> } — הזרם נפתח; done מסתיים בסופו.
 *    'done' — הגיע אירוע done; 'closed' — הזרם נסגר בלי done; 'failed' — החיבור נפל באמצע.
 * @param {string} url
 * @param {unknown} body
 * @param {{ onEvent: (event: string, data: any) => void, signal?: AbortSignal, fetchImpl?: typeof fetch }} opts
 */
export async function postSse(url, body, { onEvent, signal, fetchImpl = fetch }) {
  let res
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      cache: 'no-store',
      signal,
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify(body),
    })
  } catch (err) {
    if (err?.name === 'AbortError') return { ok: false, status: 0, data: null, error: null, aborted: true }
    return { ok: false, status: 0, data: null, error: OFFLINE_ERROR }
  }
  const type = res.headers.get('content-type') || ''
  if (!res.ok || !type.includes('text/event-stream')) {
    const data = await parseJson(res)
    if (res.ok) return { ok: false, status: res.status, data, error: GENERIC_ERROR }
    return { ok: false, status: res.status, data, error: errorText(res.status, data) }
  }
  let sawDone = false
  const done = readSseStream(res, (event, data) => {
    if (event === 'done') sawDone = true
    onEvent(event, data)
  }).then(
    () => ({ ended: sawDone ? 'done' : 'closed' }),
    () => ({ ended: sawDone ? 'done' : 'failed' }),
  )
  return { ok: true, done }
}

/** מזהה ייחודי לניסיון שליחה (נגד שליחה כפולה בשרת) */
export function newClientRequestId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}
