/**
 * מצב שיחה בדפדפן — לוגיקה טהורה (threadState.test.js). כל פונקציה מחזירה מצב חדש (או את אותו אובייקט כשאין שינוי).
 *
 * שלושה מקורות מעדכנים את אותן הודעות:
 *  1. טעינה (GET השיחה) — צילום מלא.
 *  2. זרם ה-POST של מי ששלח (messages / actions) — `message` (מצב מלא) + `text`/`thinking` (קטעים חיים).
 *  3. זרם הצופים (/events) — צילומי DB כל שנייה, כולל טקסט חלקי של תשובה בכתיבה.
 *
 * כללי האיחוד:
 *  - איחוד לפי id. צילום שה-updatedAt שלו ישן מהקיים — לא דורס.
 *  - הודעה שמוזרמת בזרם ה-POST של הלשונית הזו (liveIds) — הזרם הוא הסמכות לטקסט שלה: צילומי DB שלה
 *    בזמן הכתיבה (status: 'streaming') נזנחים, אחרת קטע שכבר הוחל היה מוכפל (צילום "abcdef" ואחריו הקטע "def").
 *    מצב סופי (complete/error/stopped/awaiting_approval) מכל מקור מחליף הכול ומוציא אותה מ-liveIds.
 *  - הודעה בכתיבה שאינה חיה כאן: צילום חדש לא מקצר טקסט ארוך יותר שכבר מוצג (סדר הגעה הפוך).
 *  - קטע טקסט חל רק על הודעה שעדיין בכתיבה — קטע מאוחר אחרי המצב הסופי לא מוסיף כפילות בסוף.
 */

/** @typedef {Record<string, any>} Message */
/** @typedef {Record<string, any>} Conversation */
/**
 * @typedef {{ conversation: Conversation|null, messages: Message[], forks: any[], pendingUser: Message|null,
 *   liveIds: string[] }} ThreadData
 */

/** @returns {ThreadData} */
export function emptyThread() {
  return { conversation: null, messages: [], forks: [], pendingUser: null, liveIds: [] }
}

function timeOf(value) {
  if (value === null || value === undefined || value === '') return NaN
  const t = new Date(value).getTime()
  return Number.isFinite(t) ? t : NaN
}

/** האם b ישן מ-a (שני זמנים תקינים בלבד; זמן חסר — לא נחשב ישן) */
export function isOlder(incoming, existing) {
  const a = timeOf(incoming)
  const b = timeOf(existing)
  return Number.isFinite(a) && Number.isFinite(b) && a < b
}

/** מיון לפי seq; הודעה בלי seq (שלד של קטע שהגיע לפני ההודעה) — בסוף, לפי סדר ההוספה */
export function sortMessages(messages) {
  return messages
    .map((m, i) => ({ m, i }))
    .sort((x, y) => {
      const a = Number.isFinite(x.m.seq) ? x.m.seq : Infinity
      const b = Number.isFinite(y.m.seq) ? y.m.seq : Infinity
      if (a !== b) return a - b
      return x.i - y.i
    })
    .map((x) => x.m)
}

function sameUserText(a, b) {
  return String(a || '').trim() === String(b || '').trim()
}

function mergeTools(existing = [], incoming = []) {
  const ids = new Set((incoming || []).map((t) => t.id))
  return [...(incoming || []), ...(existing || []).filter((t) => !ids.has(t.id))]
}

function longer(a, b) {
  const x = String(a || '')
  const y = String(b || '')
  return y.length > x.length ? y : x
}

/**
 * upsert של הודעה.
 * @param {ThreadData} state
 * @param {Message} incoming
 * @param {{ live?: boolean }} [opts]  live — ההודעה הגיעה מזרם ה-POST של הלשונית הזו
 * @returns {ThreadData}
 */
export function upsertMessage(state, incoming, { live = false } = {}) {
  if (!incoming || !incoming.id) return state
  const idx = state.messages.findIndex((m) => m.id === incoming.id)
  const isLive = state.liveIds.includes(incoming.id)
  const streaming = incoming.status === 'streaming'

  let liveIds = state.liveIds
  if (live && streaming && !isLive) liveIds = [...liveIds, incoming.id]
  else if (!streaming && isLive) liveIds = liveIds.filter((id) => id !== incoming.id)

  // הודעת המשתמש האמיתית הגיעה — ההודעה האופטימית (שעוד לא אושרה) יוצאת
  let pendingUser = state.pendingUser
  if (pendingUser && incoming.kind === 'user' && incoming.userName === pendingUser.userName && sameUserText(incoming.text, pendingUser.text)) {
    pendingUser = null
  }

  if (idx < 0) {
    return { ...state, messages: sortMessages([...state.messages, incoming]), liveIds, pendingUser }
  }

  const existing = state.messages[idx]
  if (isOlder(incoming.updatedAt, existing.updatedAt)) {
    return liveIds === state.liveIds && pendingUser === state.pendingUser ? state : { ...state, liveIds, pendingUser }
  }
  // צילום DB של הודעה שמוזרמת כאן — הזרם קובע
  if (!live && isLive && streaming) {
    return pendingUser === state.pendingUser ? state : { ...state, pendingUser }
  }

  let merged = { ...existing, ...incoming }
  // הודעה שהופכת עכשיו ל"חיה" (ה-message הראשון שלה בזרם ה-POST) — הטקסט שלה הוא נקודת הבסיס של הקטעים
  // שיבואו אחריו בזרם; צילום DB קודם (אולי ארוך יותר) לא נשמר, אחרת הקטעים היו מוכפלים מעליו.
  const becomingLive = live && !isLive
  if (streaming && existing.status === 'streaming' && !becomingLive) {
    merged = {
      ...merged,
      text: longer(existing.text, incoming.text),
      thinking: longer(existing.thinking, incoming.thinking),
      tools: mergeTools(existing.tools, incoming.tools),
      fallback: Boolean(existing.fallback || incoming.fallback),
      compacted: Boolean(existing.compacted || incoming.compacted),
    }
  }
  const messages = state.messages.slice()
  messages[idx] = merged
  const seqChanged = existing.seq !== merged.seq
  return { ...state, messages: seqChanged ? sortMessages(messages) : messages, liveIds, pendingUser }
}

/** שלד של תשובה שקיבלה קטע לפני שהגיעה ההודעה עצמה */
function placeholder(id) {
  return { id, seq: null, kind: 'assistant', status: 'streaming', text: '', thinking: '', tools: [], actions: [], fallback: false, compacted: false, updatedAt: null }
}

function withMessage(state, messageId, update, { live = true } = {}) {
  let messages = state.messages
  let idx = messages.findIndex((m) => m.id === messageId)
  if (idx < 0) {
    messages = [...messages, placeholder(messageId)]
    idx = messages.length - 1
  }
  const current = messages[idx]
  const next = update(current)
  if (next === current) return state
  const out = messages.slice()
  out[idx] = next
  const liveIds = live && !state.liveIds.includes(messageId) ? [...state.liveIds, messageId] : state.liveIds
  return { ...state, messages: out, liveIds }
}

/**
 * קטע טקסט/חשיבה חי מזרם ה-POST.
 * @param {ThreadData} state
 * @param {string} messageId
 * @param {'text'|'thinking'} field
 * @param {string} delta
 */
export function applyDelta(state, messageId, field, delta) {
  if (!messageId || typeof delta !== 'string' || !delta) return state
  const existing = state.messages.find((m) => m.id === messageId)
  if (existing && existing.status !== 'streaming') return state
  return withMessage(state, messageId, (m) => ({ ...m, [field]: `${m[field] || ''}${delta}` }))
}

/** הפעלת כלי (אירוע `tool`) */
export function addTool(state, messageId, tool) {
  if (!messageId || !tool?.id) return state
  return withMessage(state, messageId, (m) => {
    if ((m.tools || []).some((t) => t.id === tool.id)) return m
    return { ...m, tools: [...(m.tools || []), tool] }
  })
}

/** אירוע `notice`: fallback (מודל חלופי) / compaction (סיכום הקשר) */
export function applyNotice(state, messageId, kind) {
  const field = kind === 'fallback' ? 'fallback' : kind === 'compaction' || kind === 'compacted' ? 'compacted' : null
  if (!messageId || !field) return state
  return withMessage(state, messageId, (m) => (m[field] ? m : { ...m, [field]: true }))
}

/** סוף זרם ה-POST: אף הודעה כבר לא "חיה" כאן — מעכשיו צילומי DB מעדכנים אותה */
export function clearLive(state) {
  return state.liveIds.length ? { ...state, liveIds: [] } : state
}

/** upsert של השיחה עצמה (לא דורס מצב חדש בישן) */
export function upsertConversation(state, conversation) {
  if (!conversation || !conversation.id) return state
  const current = state.conversation
  if (current && current.id === conversation.id && isOlder(conversation.updatedAt, current.updatedAt)) return state
  return { ...state, conversation: current && current.id === conversation.id ? { ...current, ...conversation } : conversation }
}

/** כותרת אוטומטית (אירוע `title`) */
export function applyTitle(state, title) {
  if (!state.conversation || typeof title !== 'string' || !title) return state
  return { ...state, conversation: { ...state.conversation, title, titleSource: state.conversation.titleSource === 'manual' ? 'manual' : 'auto' } }
}

/**
 * צילום מלא (GET השיחה): משתלב דרך upsertMessage — כך שטעינה באמצע זרם לא מוחקת טקסט חי.
 * @param {ThreadData} state
 * @param {{ conversation: Conversation, messages: Message[], forks?: any[] }} snapshot
 */
export function applySnapshot(state, snapshot) {
  let next = upsertConversation(state, snapshot.conversation)
  for (const m of snapshot.messages || []) next = upsertMessage(next, m)
  return { ...next, forks: Array.isArray(snapshot.forks) ? snapshot.forks : next.forks }
}

/** הסמן לזרם הצופים: ה-updatedAt המאוחר מבין ההודעות שהתקבלו מהשרת (שלד מקומי לא נחשב) */
export function latestUpdatedAt(state) {
  let best = NaN
  let raw = null
  for (const m of state.messages) {
    const t = timeOf(m.updatedAt)
    if (Number.isFinite(t) && !(t <= best)) {
      best = t
      raw = m.updatedAt
    }
  }
  return raw === null ? null : new Date(raw).toISOString()
}

/** toolUseId → תוצאת הכלי (מהודעות tool_results) */
export function toolResultsById(messages) {
  const map = new Map()
  for (const m of messages || []) {
    if (m.kind !== 'tool_results') continue
    for (const r of m.results || []) if (r?.toolUseId) map.set(r.toolUseId, r)
  }
  return map
}

/** ההודעות שמוצגות כבועות (tool_results משמשות רק לסימון ליד הכלי) */
export function visibleMessages(messages) {
  return (messages || []).filter((m) => m.kind === 'user' || m.kind === 'assistant')
}

/** האם יש תשובה בכתיבה בשיחה (לפי השרת או לפי הודעה בכתיבה) */
export function hasActiveRun(state) {
  if (state.conversation?.activeRun) return true
  return state.messages.some((m) => m.kind === 'assistant' && m.status === 'streaming')
}

/**
 * ההודעה האחרונה, אם אפשר "לנסות שוב" ממנה: תשובה שנכשלה או נעצרה, כשאין ריצה פעילה.
 * @returns {Message|null}
 */
export function retryableMessage(state) {
  if (hasActiveRun(state)) return null
  const shown = visibleMessages(state.messages)
  const last = shown[shown.length - 1]
  if (!last) return null
  if (last.kind === 'assistant' && (last.status === 'error' || last.status === 'stopped')) return last
  return null
}

/** הסתעפויות שיצאו מהודעה מסוימת */
export function forksAt(forks, messageId) {
  return (forks || []).filter((f) => f.forkedFromMessageId && f.forkedFromMessageId === messageId)
}
