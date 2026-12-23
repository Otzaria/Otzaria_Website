/**
 * ה-store של צ'אט ה-AI בדפדפן: השיחות הפתוחות, זרמי הריצה, זרם הצופים ורשימת השיחות בסרגל.
 *
 * למה store מחוץ ל-React ולמה ברמת ה-layout: ה-store נוצר פעם אחת ב-AiChatProvider, שיושב ב-layout של
 * /library/ai — וה-layout לא נטען מחדש במעבר בין /library/ai ל-/library/ai/<id>. כך שליחת ההודעה הראשונה
 * בשיחה חדשה: יוצרים את השיחה, פותחים את זרם ה-POST כאן (לא בתוך רכיב הדף), ורק אז router.replace לכתובת
 * השיחה. הדף החדש נרשם לאותו מצב ומקבל את הזרם החי מהנקודה שבה הוא נמצא — בלי לאבד אף קטע, ובלי שליחה
 * כפולה. ממשק המנוי מתאים ל-useSyncExternalStore (subscribe + getSnapshot יציב).
 *
 * הלוגיקה הטהורה של האיחוד — threadState.js; קריאות הרשת — chatApi.js. טסטים: aiChatStore.test.js.
 */
import { apiJson, conversationUrl, newClientRequestId, postSse, AI_API } from './chatApi'
import {
  addTool,
  applyDelta,
  applyNotice,
  applySnapshot,
  applyTitle,
  clearLive,
  emptyThread,
  latestUpdatedAt,
  upsertConversation,
  upsertMessage,
} from './threadState'
import { mergeConversations, requestErrorFrom, upsertListItem } from './conversationListState'

/** המפתח של מסך "שיחה חדשה" (לפני שיש מזהה) */
export const NEW_CHAT = '__new__'

export const FEED_BACKOFF_MS = [1000, 2000, 5000, 10000, 30000]

/**
 * @typedef {import('./threadState').ThreadData & {
 *   loading: boolean, loaded: boolean, notFound: boolean, loadError: string|null,
 *   request: 'idle'|'sending'|'streaming', requestError: ReturnType<typeof requestErrorFrom>|null,
 *   deciding: string|null, stopping: boolean, runError: string|null }} ThreadView
 */

/** @returns {ThreadView} */
function blankThread() {
  return { ...emptyThread(), loading: false, loaded: false, notFound: false, loadError: null, request: 'idle', requestError: null, deciding: null, stopping: false, runError: null }
}

const EMPTY_THREAD = Object.freeze(blankThread())

/**
 * @param {{ viewerName?: string, fetchImpl?: typeof fetch, EventSourceImpl?: any,
 *   setTimeoutImpl?: typeof setTimeout, clearTimeoutImpl?: typeof clearTimeout }} [opts]
 */
export function createAiChatStore({
  viewerName = '',
  fetchImpl = (...args) => fetch(...args),
  EventSourceImpl = typeof EventSource === 'undefined' ? null : EventSource,
  setTimeoutImpl = (fn, ms) => setTimeout(fn, ms),
  clearTimeoutImpl = (t) => clearTimeout(t),
} = {}) {
  const me = String(viewerName || '').trim() || 'משתמש'
  /** @type {Map<string, ThreadView>} */
  const threads = new Map()
  let list = { items: [], nextCursor: null, q: '', loading: false, loadingMore: false, error: null, loaded: false, fetchedAt: 0 }
  let listRequest = 0
  const listeners = new Set()
  /** זרמי הצופים: id → { count, es, timer, attempt } */
  const feeds = new Map()
  /** שיחה שנוצרה למסך החדש אבל ההודעה הראשונה נדחתה (מכסה וכו') — משתמשים בה בניסיון הבא */
  let pendingNewId = null
  /** ניסיון שליחה שתוצאתו לא ידועה (החיבור נפל) — אותו clientRequestId בניסיון זהה, והשרת יזהה כפילות */
  let unknownAttempt = null

  function emit() {
    for (const l of listeners) l()
  }

  function getThread(id) {
    return threads.get(id) || EMPTY_THREAD
  }

  /** @param {string} id @param {(t: ThreadView) => ThreadView} fn */
  function update(id, fn) {
    const prev = threads.get(id) || blankThread()
    const next = fn(prev)
    if (next === prev) return
    threads.set(id, next)
    emit()
  }

  function setList(patch) {
    // fetchedAt — "עכשיו" של הקיבוץ לתקופות (היום / אתמול…), מתעדכן עם כל שינוי ברשימה
    list = { ...list, ...patch, ...('items' in patch ? { fetchedAt: Date.now() } : {}) }
    emit()
  }

  function touchList(conversation) {
    const items = upsertListItem(list.items, conversation, { searching: Boolean(list.q) })
    if (items !== list.items) setList({ items })
  }

  // ---------- טעינת שיחה ----------

  async function loadThread(id, { silent = false } = {}) {
    if (!silent) update(id, (t) => ({ ...t, loading: true, loadError: null }))
    const r = await apiJson(conversationUrl(id), { fetchImpl })
    if (!r.ok) {
      update(id, (t) => ({ ...t, loading: false, notFound: r.status === 404, loadError: r.status === 404 || silent ? t.loadError : r.error }))
      return r
    }
    update(id, (t) => ({ ...applySnapshot(t, r.data), loading: false, loaded: true, notFound: false, loadError: null }))
    if (r.data?.conversation) touchList(r.data.conversation)
    return r
  }

  // ---------- אירועי ריצה (זרם ה-POST) ----------

  function onRunEvent(id, event, data) {
    switch (event) {
      case 'accepted':
        update(id, (t) => {
          let next = upsertConversation(t, data?.conversation)
          if (data?.userMessage) next = upsertMessage(next, data.userMessage)
          return { ...next, pendingUser: null }
        })
        if (data?.conversation) touchList(data.conversation)
        break
      case 'decided':
        update(id, (t) => ({ ...upsertMessage(t, data?.message), deciding: null }))
        break
      case 'message':
        update(id, (t) => upsertMessage(t, data?.message, { live: true }))
        break
      case 'text':
      case 'thinking':
        update(id, (t) => applyDelta(t, data?.messageId, event, data?.delta))
        break
      case 'tool':
        update(id, (t) => addTool(t, data?.messageId, data?.tool))
        break
      case 'notice':
        update(id, (t) => applyNotice(t, data?.messageId, data?.kind))
        break
      case 'title':
        update(id, (t) => applyTitle(t, data?.title))
        {
          const c = getThread(id).conversation
          if (c) touchList(c)
        }
        break
      case 'error':
        // לרוב השגיאה כבר נשמרה על ההודעה (ותגיע ב-message / בטעינה בסוף הזרם)
        update(id, (t) => ({ ...t, runError: typeof data?.message === 'string' ? data.message : 'אירעה שגיאה בתשובה' }))
        if (data?.message && typeof data.message === 'object') update(id, (t) => upsertMessage(t, data.message, { live: true }))
        break
      default:
        break
    }
  }

  function finishStream(id) {
    update(id, (t) => ({ ...clearLive(t), request: 'idle', deciding: null, stopping: false }))
    // מצב סופי מהשרת: activeRun, הודעות שנסגרו בשגיאה פנימית, כותרת
    loadThread(id, { silent: true })
    refreshList()
  }

  /**
   * מפעיל בקשה שמחזירה זרם ריצה ומחבר אותה לשיחה.
   * @returns {Promise<{ ok: boolean, error?: any }>}
   */
  async function runRequest(id, url, body, { errorKey = id } = {}) {
    const r = await postSse(url, body, { onEvent: (e, d) => onRunEvent(id, e, d), fetchImpl })
    if (!r.ok) return { ok: false, response: r, errorKey }
    update(id, (t) => ({ ...t, request: 'streaming', requestError: null, runError: null }))
    r.done.then(() => finishStream(id))
    return { ok: true }
  }

  // ---------- שליחה ----------

  /**
   * שליחת הודעה. target — מזהה שיחה, או null למסך "שיחה חדשה" (השיחה נוצרת כאן).
   * מחזיר אחרי שהשרת קיבל את הבקשה (הזרם נפתח) או דחה אותה — כך תיבת הכתיבה מתנקה רק כשההודעה באמת נשלחה.
   * @param {string|null} target
   * @param {{ text: string, attachmentIds?: string[], attachments?: any[], model?: string|null }} input
   * @returns {Promise<{ ok: boolean, conversationId: string|null }>}
   */
  async function send(target, { text, attachmentIds = [], attachments = [], model = null }) {
    const key = target || NEW_CHAT
    const current = getThread(key)
    if (current.request !== 'idle') return { ok: false, conversationId: target }
    update(key, (t) => ({ ...t, request: 'sending', requestError: null }))

    let id = target
    if (!id) {
      id = pendingNewId
      if (!id) {
        const created = await apiJson(`${AI_API}/conversations`, { method: 'POST', body: {}, fetchImpl })
        if (!created.ok || !created.data?.conversation?.id) {
          update(key, (t) => ({ ...t, request: 'idle', requestError: requestErrorFrom(created) }))
          return { ok: false, conversationId: null }
        }
        id = created.data.conversation.id
        pendingNewId = id
        update(id, (t) => ({ ...upsertConversation(t, created.data.conversation), loaded: true }))
      }
      update(id, (t) => ({ ...t, request: 'sending' }))
    }

    const attemptKey = JSON.stringify([id, text, attachmentIds, model])
    const clientRequestId = unknownAttempt?.key === attemptKey ? unknownAttempt.clientRequestId : newClientRequestId()
    const pendingUser = { id: `local-${clientRequestId}`, kind: 'user', text, attachments, userName: me, createdAt: new Date().toISOString(), status: 'sending' }
    update(id, (t) => ({ ...t, pendingUser, requestError: null }))

    const body = { text, attachments: attachmentIds, clientRequestId, ...(model ? { model } : {}) }
    const result = await runRequest(id, conversationUrl(id, '/messages'), body)
    if (result.ok) {
      unknownAttempt = null
      if (!target) {
        pendingNewId = null
        update(NEW_CHAT, (t) => ({ ...t, request: 'idle', requestError: null }))
      }
      return { ok: true, conversationId: id }
    }

    const r = result.response
    if (r.status === 0) unknownAttempt = { key: attemptKey, clientRequestId }
    const error = requestErrorFrom(r)
    if (error.kind === 'duplicate') {
      // הניסיון הקודם (שהחיבור שלו נפל) כבר נקלט בשרת — זו אותה הודעה
      unknownAttempt = null
      update(id, (t) => ({ ...t, pendingUser: null, request: 'idle' }))
      if (!target) {
        pendingNewId = null
        update(NEW_CHAT, (t) => ({ ...t, request: 'idle', requestError: null }))
      }
      loadThread(id, { silent: true })
      return { ok: true, conversationId: id }
    }
    update(id, (t) => ({ ...t, pendingUser: null, request: 'idle', requestError: target ? error : null }))
    if (!target) update(NEW_CHAT, (t) => ({ ...t, request: 'idle', requestError: error }))
    return { ok: false, conversationId: target }
  }

  /** "נסה שוב" אחרי שגיאה/עצירה — מריץ שוב את הסוכן על ההיסטוריה */
  async function retry(id, { model = null } = {}) {
    if (getThread(id).request !== 'idle') return { ok: false }
    update(id, (t) => ({ ...t, request: 'sending', requestError: null }))
    const body = { retry: true, clientRequestId: newClientRequestId(), ...(model ? { model } : {}) }
    const result = await runRequest(id, conversationUrl(id, '/messages'), body)
    if (!result.ok) update(id, (t) => ({ ...t, request: 'idle', requestError: requestErrorFrom(result.response) }))
    return { ok: result.ok }
  }

  /** הכרעה בפעולה שממתינה לאישור (גם היא מחזירה זרם — הסוכן ממשיך אחרי ההכרעה) */
  async function decide(id, { messageId, toolUseId, decision }) {
    if (getThread(id).request !== 'idle') return { ok: false }
    update(id, (t) => ({ ...t, request: 'sending', deciding: toolUseId, requestError: null }))
    const result = await runRequest(id, conversationUrl(id, '/actions'), { messageId, toolUseId, decision })
    if (!result.ok) {
      const error = requestErrorFrom(result.response)
      update(id, (t) => ({ ...t, request: 'idle', deciding: null, requestError: error }))
      if (error.kind === 'already_decided') loadThread(id, { silent: true })
    }
    return { ok: result.ok }
  }

  async function stop(id) {
    update(id, (t) => ({ ...t, stopping: true }))
    const r = await apiJson(conversationUrl(id, '/stop'), { method: 'POST', body: {}, fetchImpl })
    if (!r.ok || r.data?.ok === false) {
      update(id, (t) => ({ ...t, stopping: false, requestError: r.ok ? null : requestErrorFrom(r) }))
      if (r.ok) loadThread(id, { silent: true })
    }
    return r
  }

  function dismissError(id) {
    update(id, (t) => (t.requestError || t.runError ? { ...t, requestError: null, runError: null } : t))
  }

  // ---------- כותרת והסתעפות ----------

  async function rename(id, title) {
    const r = await apiJson(conversationUrl(id), { method: 'PATCH', body: { title }, fetchImpl })
    if (r.ok && r.data?.conversation) {
      update(id, (t) => upsertConversation(t, r.data.conversation))
      touchList(r.data.conversation)
    }
    return r
  }

  /** @returns {Promise<{ ok: boolean, conversation?: any, error?: string|null }>} */
  async function fork(id, { messageId, inclusive = true }) {
    const r = await apiJson(conversationUrl(id, '/fork'), { method: 'POST', body: { messageId, inclusive }, fetchImpl })
    if (!r.ok || !r.data?.conversation) return { ok: false, error: r.error }
    const conversation = r.data.conversation
    update(conversation.id, (t) => upsertConversation(t, conversation))
    touchList(conversation)
    // רשימת ההסתעפויות של המקור
    loadThread(id, { silent: true })
    return { ok: true, conversation }
  }

  /**
   * עריכת הודעה שנשלחה = הסתעפות לפני ההודעה (inclusive: false) ושליחת הנוסח החדש בשיחה החדשה.
   * אם ההסתעפות הצליחה והשליחה נכשלה — הנוסח נשמר כטיוטה של השיחה החדשה, כדי שלא ילך לאיבוד.
   * @returns {Promise<{ ok: boolean, conversationId?: string, sent?: boolean, error?: string|null }>}
   */
  async function editAndResend(id, { messageId, text, model = null }) {
    const forked = await fork(id, { messageId, inclusive: false })
    if (!forked.ok) return { ok: false, error: forked.error }
    const newId = forked.conversation.id
    const sent = await send(newId, { text, model })
    if (!sent.ok) {
      try {
        window.localStorage.setItem(`ai-chat:draft:${newId}`, text)
      } catch {
        /* אין אחסון — הטקסט נשאר בשגיאה בלבד */
      }
    }
    return { ok: true, conversationId: newId, sent: sent.ok }
  }

  // ---------- זרם הצופים (/events) ----------

  function openFeed(id) {
    const feed = feeds.get(id)
    if (!feed || !EventSourceImpl) return
    const since = latestUpdatedAt(getThread(id))
    const url = conversationUrl(id, `/events${since ? `?since=${encodeURIComponent(since)}` : ''}`)
    const es = new EventSourceImpl(url)
    feed.es = es
    es.addEventListener('open', () => {
      feed.attempt = 0
    })
    es.addEventListener('message', (ev) => {
      const data = safeParse(ev.data)
      if (data?.message) update(id, (t) => upsertMessage(t, data.message))
    })
    es.addEventListener('conversation', (ev) => {
      const data = safeParse(ev.data)
      if (!data?.conversation) return
      update(id, (t) => {
        const next = upsertConversation(t, data.conversation)
        // הריצה הסתיימה (אצל כל אחד) — בקשת העצירה כבר לא רלוונטית
        return next.conversation?.activeRun ? next : { ...next, stopping: false }
      })
      touchList(data.conversation)
    })
    es.onerror = () => {
      // השרת סוגר את הזרם אחרי 10 דקות, וגם רשת שנפלה מגיעה לכאן. EventSource היה מתחבר שוב לאותה
      // כתובת (עם since ישן) — לכן סוגרים ומתחברים בעצמנו, עם since מעודכן והשהיה הולכת וגדלה.
      es.close()
      if (feeds.get(id) !== feed || feed.count <= 0) return
      const delay = FEED_BACKOFF_MS[Math.min(feed.attempt, FEED_BACKOFF_MS.length - 1)]
      feed.attempt += 1
      feed.timer = setTimeoutImpl(() => {
        feed.timer = null
        if (feeds.get(id) === feed && feed.count > 0) openFeed(id)
      }, delay)
    }
  }

  /** מנוי לזרם הצופים של שיחה (ספירת הפניות); מחזיר פונקציית שחרור */
  function retainFeed(id) {
    let feed = feeds.get(id)
    if (feed) feed.count += 1
    else {
      feed = { count: 1, es: null, timer: null, attempt: 0 }
      feeds.set(id, feed)
      openFeed(id)
    }
    let released = false
    return () => {
      if (released) return
      released = true
      feed.count -= 1
      if (feed.count > 0) return
      feed.es?.close()
      if (feed.timer) clearTimeoutImpl(feed.timer)
      feeds.delete(id)
    }
  }

  // ---------- רשימת השיחות ----------

  async function fetchListPage(q, cursor) {
    const params = new URLSearchParams()
    if (q) params.set('q', q)
    if (cursor) params.set('cursor', cursor)
    const qs = params.toString()
    return apiJson(`${AI_API}/conversations${qs ? `?${qs}` : ''}`, { fetchImpl })
  }

  async function loadList(q = list.q) {
    const req = ++listRequest
    setList({ q, loading: true, loadingMore: false, error: null, ...(q !== list.q ? { items: [], nextCursor: null } : {}) })
    const r = await fetchListPage(q, null)
    if (req !== listRequest) return
    if (!r.ok) return setList({ loading: false, error: r.error })
    setList({ items: mergeConversations([], r.data?.conversations), nextCursor: r.data?.nextCursor || null, loading: false, loaded: true })
  }

  async function loadMore() {
    if (!list.nextCursor || list.loadingMore || list.loading) return
    const req = listRequest
    setList({ loadingMore: true })
    const r = await fetchListPage(list.q, list.nextCursor)
    if (req !== listRequest) return
    if (!r.ok) return setList({ loadingMore: false, error: r.error })
    setList({ items: mergeConversations(list.items, r.data?.conversations), nextCursor: r.data?.nextCursor || null, loadingMore: false })
  }

  /** רענון שקט של העמוד הראשון (שיחות חדשות/שעודכנו) בלי לאבד עמודים שכבר נטענו */
  async function refreshList() {
    if (list.loading) return
    const req = listRequest
    const r = await fetchListPage(list.q, null)
    if (req !== listRequest || !r.ok) return
    setList({ items: mergeConversations(list.items, r.data?.conversations), loaded: true, ...(list.loaded ? {} : { nextCursor: r.data?.nextCursor || null }) })
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getThread,
    getList: () => list,
    viewerName: me,
    loadThread,
    send,
    retry,
    decide,
    stop,
    dismissError,
    rename,
    fork,
    editAndResend,
    retainFeed,
    loadList,
    loadMore,
    refreshList,
  }
}

function safeParse(raw) {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}
