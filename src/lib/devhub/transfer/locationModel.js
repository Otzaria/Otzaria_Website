/**
 * מודל מיקום הדיווח לאורך העברות — טהור, בלי DB ובלי רשת. הוא מגדיר מה אמור לקרות לדיווח כשהאירועים מגיעים
 * כפולים, באיחור, בסדר הפוך, או לא מגיעים בכלל; והפיילוט (52-TRANSFER-AND-DEDUPLICATION §7) משווה אליו את התנהגות
 * הקוד האמיתי (src/lib/app-reports/transfer.js) במאגרי בדיקה. הוא אינו מחליף את הקוד האמיתי.
 *
 * עקרונות (זהים לתיקון #322):
 *  - המזהה היציב הוא reportId; המיקום (מאגר + מספר) הוא רק שדה מתעדכן, והמיקומים הקודמים נשמרים בהיסטוריה.
 *  - אירוע שקשור למיקום (סגירה / פתיחה / תגובה) משפיע רק כשהמיקום הוא הנוכחי. מיקום ישן — מתעלמים (late_ignored).
 *    מיקום שלא מוכר — לא נוגעים (unrelated), כדי שאותו מספר במאגר אחר לא יפגע בדיווח זר. עם nodeId של הדיווח —
 *    מבקשים סנכרון (needs_reconcile), לעולם לא סוגרים.
 *  - מייל סגירה רק כשהסגירה נקבעה במיקום הנוכחי, סיבת הסגירה completed, ובפעם הראשונה בלבד.
 *  - אירוע העברה שמגיע לפני קודמו נשמר בהמתנה ומוחל אחרי שקודמו הגיע. סנכרון (observed) משלים אירוע שלא הגיע.
 */

const MAX_SEEN = 500
const MAX_PENDING = 20

const lc = (s) => String(s ?? '').toLowerCase()
const sameLoc = (a, b) => Boolean(a && b) && lc(a.repo) === lc(b.repo) && a.number === b.number
const ms = (iso) => (iso ? Date.parse(iso) : NaN)
const clone = (v) => structuredClone(v)
const loc = (l) => ({ repo: l.repo, number: l.number, nodeId: l.nodeId ?? null })

/** @param {{ reportId: string, location: {repo:string, number:number, nodeId?:string|null}, at?: string }} init */
export function initialLocationState({ reportId, location, at = null }) {
  return {
    reportId, current: loc(location), status: 'open', closureNotified: false, lastMoveAt: at,
    history: [], seen: [], pending: [], reconcileRequested: false,
  }
}

const inHistory = (state, l) => state.history.some((h) => sameLoc(h, l))

function doMove(state, to, { at, deliveryId = null, source, inferred = false }) {
  state.history.push({ ...loc(state.current), movedAt: at ?? null, source, deliveryId, ...(inferred ? { inferred: true } : {}) })
  state.current = loc(to)
  state.lastMoveAt = at ?? state.lastMoveAt
}

/** מחיל אירועי העברה שהמתינו, כל עוד יש אחד שהמקור שלו הוא המיקום הנוכחי */
function drainPending(state, effects) {
  let progressed = true
  while (progressed) {
    progressed = false
    state.pending = state.pending.filter((p) => !inHistory(state, p.from))
    state.pending.sort((a, b) => ms(a.at) - ms(b.at))
    const i = state.pending.findIndex((p) => sameLoc(p.from, state.current))
    if (i >= 0) {
      const [p] = state.pending.splice(i, 1)
      doMove(state, p.to, { at: p.at, deliveryId: p.deliveryId ?? null, source: 'webhook' })
      effects.push({ type: 'moved', from: p.from, to: loc(p.to) })
      progressed = true
    }
  }
}

function setClosed(state, effects, stateReason) {
  state.status = 'closed'
  effects.push({ type: 'closed', location: loc(state.current), stateReason: stateReason ?? null })
  if (stateReason === 'completed' && !state.closureNotified) {
    state.closureNotified = true
    effects.push({ type: 'send-closure-email', reportId: state.reportId, location: loc(state.current) })
  }
}

/**
 * @param {ReturnType<typeof initialLocationState>} prev
 * @param {{ type: 'transferred'|'closed'|'reopened'|'commented'|'observed', deliveryId?: string, at?: string,
 *   from?: {repo:string, number:number}, to?: object, location?: {repo:string, number:number, nodeId?:string}, nodeId?: string,
 *   state?: 'open'|'closed', stateReason?: string|null }} event
 * @returns {{ state: ReturnType<typeof initialLocationState>, effects: object[], outcome: { code: string } }}
 */
export function applyLocationEvent(prev, event) {
  const state = clone(prev)
  const effects = []
  const done = (code) => {
    if (event.deliveryId && !state.seen.includes(event.deliveryId)) state.seen.push(event.deliveryId)
    if (state.seen.length > MAX_SEEN) state.seen.splice(0, state.seen.length - MAX_SEEN)
    return { state, effects, outcome: { code } }
  }
  if (event.deliveryId && state.seen.includes(event.deliveryId)) return { state, effects, outcome: { code: 'duplicate' } }

  if (event.type === 'transferred') {
    if (inHistory(state, event.from) || sameLoc(event.to, state.current)) return done('late_ignored')
    if (sameLoc(event.from, state.current)) {
      if (ms(event.at) < ms(state.lastMoveAt)) return done('late_ignored')
      doMove(state, event.to, { at: event.at, deliveryId: event.deliveryId ?? null, source: 'webhook' })
      effects.push({ type: 'moved', from: loc(event.from), to: loc(event.to) })
      drainPending(state, effects)
      return done('moved')
    }
    if (state.pending.length >= MAX_PENDING) state.pending.shift()
    state.pending.push({ from: loc(event.from), to: loc(event.to), at: event.at ?? null, deliveryId: event.deliveryId ?? null })
    return done('pending')
  }

  if (event.type === 'observed') {
    const stale = ms(event.at) < ms(state.lastMoveAt)
    let code = 'synced'
    if (!sameLoc(event.location, state.current)) {
      if (inHistory(state, event.location) || stale) return done('stale_observation')
      doMove(state, event.location, { at: event.at, source: 'reconcile', inferred: true })
      effects.push({ type: 'moved', from: loc(state.history.at(-1)), to: loc(event.location) })
      drainPending(state, effects)
      code = 'reconciled'
    }
    state.current.nodeId = event.location.nodeId ?? state.current.nodeId
    state.reconcileRequested = false
    if (event.state === 'closed' && state.status === 'open') setClosed(state, effects, event.stateReason)
    else if (event.state === 'open' && state.status === 'closed') {
      state.status = 'open'
      effects.push({ type: 'reopened', location: loc(state.current) })
    }
    return done(code)
  }

  // סגירה / פתיחה / תגובה: קשורים למיקום
  if (!['closed', 'reopened', 'commented'].includes(event.type)) return done('unknown_event')
  const at = event.location
  if (sameLoc(at, state.current)) {
    if (event.type === 'commented') {
      effects.push({ type: 'route-comment', reportId: state.reportId, location: loc(state.current) })
      return done('comment_applied')
    }
    if (event.type === 'closed') {
      if (state.status === 'closed') return done('already_closed')
      setClosed(state, effects, event.stateReason)
      return done('closed')
    }
    if (state.status === 'open') return done('already_open')
    state.status = 'open'
    effects.push({ type: 'reopened', location: loc(state.current) })
    return done('reopened')
  }
  const past = state.history.find((h) => sameLoc(h, at))
  if (past) {
    // אירוע שקדם להעברה עשוי לשנות את מצב ה-issue שעבר: מבקשים סנכרון, ולא פועלים על הישן
    if (event.type !== 'commented' && ms(event.at) < ms(past.movedAt)) state.reconcileRequested = true
    return done('late_ignored')
  }
  if (event.nodeId && [state.current.nodeId, ...state.history.map((h) => h.nodeId)].filter(Boolean).includes(event.nodeId)) {
    state.reconcileRequested = true
    return done('needs_reconcile')
  }
  return done('unrelated')
}

/** הרצת סדרת אירועים. מחזיר את המצב הסופי, כל ה-effects ואת קודי התוצאה בסדר */
export function replayLocationEvents(state, events) {
  let cur = state
  const effects = []
  const outcomes = []
  for (const e of events) {
    const r = applyLocationEvent(cur, e)
    cur = r.state
    effects.push(...r.effects)
    outcomes.push(r.outcome.code)
  }
  return { state: cur, effects, outcomes }
}
