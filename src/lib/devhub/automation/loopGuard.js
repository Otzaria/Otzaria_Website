/**
 * מניעת לולאות והגנה על החלטות ידניות — הכול על ה-store המשותף (לא בזיכרון תהליך):
 *
 *  - תיוג מקור אירוע: כל כתיבה של האוטומציה נרשמת (nodeId + שדה + ערך) לחלון זמן; אירוע webhook / סנכרון שמגיע
 *    אחר כך עם אותו ערך מזוהה כהד של האוטומציה עצמה ולא מעורר חישוב חדש. הרשומה נשמרת ב-store, ולכן שורדת הפעלה
 *    מחדש ועובדת בין תהליכים.
 *  - החלטה ידנית של מתחזק: אירוע חיצוני (לא אוטומציה) שמשנה סטטוס, מאדם עם הרשאת מתחזק — נרשם, והמנוע לא ידרוס אותו
 *    עד שמתחזק יבטל את הנעילה (או יחליף בהחלטה אחרת).
 *  - מתג כיבוי: env או רשומה ב-store; אם אי אפשר לקרוא את ה-store — נחשב כבוי (fail-closed), לא "אולי בסדר".
 */
import { isEnvKilled } from './flags.js'

export const ORIGIN_WINDOW_MS = 24 * 60 * 60_000
const SKEW_MS = 60_000

const fieldKey = (nodeId, field) => `${nodeId}:${field}`

async function upsert(store, ns, key, value, opts) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const ins = await store.insertIfAbsent(ns, key, value, opts)
    if (ins.inserted) return ins.record
    const cur = ins.record ?? await store.get(ns, key)
    if (!cur) continue
    const rep = await store.replaceIfVersion(ns, key, cur.version, value, opts)
    if (rep.ok) return rep.record
  }
  throw new Error('store upsert contention')
}

/** רישום כתיבה של האוטומציה (לפני או מיד אחרי שליחתה ל-GitHub) */
export function recordOwnWrite(store, { nodeId, field, value, transitionKey = null, now = Date.now }) {
  return upsert(store, 'origin', fieldKey(nodeId, field), { value, at: new Date(now()).toISOString(), transitionKey }, { ttlMs: ORIGIN_WINDOW_MS })
}

/**
 * @param {*} store
 * @param {{ nodeId: string, field: string, value: unknown, actor?: string|null, at?: string|null }} event
 * @param {{ automationLogins?: string[] }} [opts]
 * @returns {Promise<{ origin: 'automation'|'external', reason: string }>}
 */
export async function classifyEvent(store, event, { automationLogins = [] } = {}) {
  const actor = String(event.actor || '').toLowerCase()
  if (actor && automationLogins.some((l) => l.toLowerCase() === actor)) return { origin: 'automation', reason: 'actor' }
  const rec = await store.get('origin', fieldKey(event.nodeId, event.field))
  if (rec && JSON.stringify(rec.value.value) === JSON.stringify(event.value)) {
    const wroteAt = Date.parse(rec.value.at)
    const eventAt = event.at ? Date.parse(event.at) : null
    // אירוע שקדם לכתיבה של האוטומציה (מעבר לסטייה סבירה) אינו הד שלה
    if (eventAt == null || Number.isNaN(eventAt) || eventAt >= wroteAt - SKEW_MS) return { origin: 'automation', reason: 'echo' }
  }
  return { origin: 'external', reason: 'no-origin-record' }
}

export function recordManualDecision(store, { nodeId, field, value, actor, now = Date.now }) {
  return upsert(store, 'manual', fieldKey(nodeId, field), { value, actor, at: new Date(now()).toISOString() })
}
export async function getManualDecision(store, nodeId, field) {
  return (await store.get('manual', fieldKey(nodeId, field)))?.value ?? null
}
export function clearManualDecision(store, nodeId, field) {
  return store.remove('manual', fieldKey(nodeId, field))
}

/**
 * עיבוד אירוע שינוי שדה: הד של האוטומציה — מתעלמים; שינוי חיצוני מאדם שהוא מתחזק — נעילה ידנית; אחר — רק מתועד.
 * @returns {Promise<{ action: 'ignored-echo'|'manual-recorded'|'external-noted', origin: string }>}
 */
export async function handleFieldEvent(store, event, { automationLogins = [], isMaintainer = () => false, now = Date.now } = {}) {
  const c = await classifyEvent(store, event, { automationLogins })
  if (c.origin === 'automation') return { action: 'ignored-echo', origin: c.reason }
  if (event.actor && await isMaintainer(event.actor)) {
    await recordManualDecision(store, { nodeId: event.nodeId, field: event.field, value: event.value, actor: event.actor, now })
    return { action: 'manual-recorded', origin: 'external' }
  }
  return { action: 'external-noted', origin: 'external' }
}

/**
 * @returns {Promise<{ killed: boolean, reason: 'env'|'store'|'unverifiable'|null }>}
 */
export async function isKilled({ env = process.env, store }) {
  if (isEnvKilled(env)) return { killed: true, reason: 'env' }
  try {
    const rec = await store.get('config', 'kill')
    return rec?.value?.on ? { killed: true, reason: 'store' } : { killed: false, reason: null }
  } catch {
    return { killed: true, reason: 'unverifiable' }
  }
}

export function setKillSwitch(store, { on, actor, now = Date.now }) {
  return upsert(store, 'config', 'kill', { on: Boolean(on), by: actor ?? null, at: new Date(now()).toISOString() })
}
