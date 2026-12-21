'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { defaultPrefs, parsePrefs, prefsKey, serializePrefs } from '@/lib/devhub/hub/views'

export const PREFS_ENDPOINT = '/api/developers/hub/prefs'
const FLUSH_DELAY_MS = 800
const MAX_ATTEMPTS = 3

async function request(method, body, { keepalive = false } = {}) {
  const res = await fetch(PREFS_ENDPOINT, { method, credentials: 'same-origin', keepalive, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  let json = null
  try { json = await res.json() } catch { /* תשובה לא תקינה */ }
  return { status: res.status, json }
}

/**
 * העדפות אישיות של מרכז העבודה (צפיפות, עמודות, קבוצות, מועדפים, תצוגות שמורות, מסך ראשי, ברירות מחדל), לפי משתמש.
 *
 * מקור האמת הוא החשבון (GET/PUT /api/developers/hub/prefs, עם rev ו-409); localStorage נשאר גיבוי ומצב לא מקוון:
 *  - ברינדור הראשון — ברירת מחדל (כמו בשרת); אחרי ה-hydration נטענות ההעדפות מ-localStorage מיד (ready), ואז מהחשבון (settled).
 *    יש רשומה בחשבון — היא קובעת (ועוברת ל-localStorage); אין רשומה אבל יש העדפות מקומיות — הן מועלות לחשבון (מעבר חד-פעמי).
 *  - כל שינוי נשמר מיד ב-localStorage ונשלח לחשבון בדחייה קצרה. התנגשות (409, מכשיר אחר) — מאמצים את מצב החשבון ומריצים מחדש עליו
 *    את השינויים המקומיים שעוד לא נשמרו (rebase), ושולחים שוב.
 *  - כשל רשת / אחסון / ללא משתמש — ההעדפות נשארות מקומיות ולא שוברות דבר (sync = 'offline'). ההעדפות אינן מעניקות הרשאה: הן
 *    רק הגדרות תצוגה, ובחירות מאגרים מסוננות מחדש מול מה שהשרת שלח לצופה (resolveScope).
 * @param {string|null|undefined} userId
 * @returns {{ prefs: ReturnType<typeof defaultPrefs>, update: (fn: (p: ReturnType<typeof defaultPrefs>) => ReturnType<typeof defaultPrefs>) => void,
 *   ready: boolean, settled: boolean, sync: 'local'|'syncing'|'synced'|'offline' }}
 */
export function useHubPrefs(userId) {
  const key = prefsKey(userId)
  const [prefs, setPrefs] = useState(defaultPrefs)
  const [ready, setReady] = useState(false)
  const [settled, setSettled] = useState(false)
  const [sync, setSync] = useState('local')
  // Each identity owns its queue and revision. In-flight requests must never update a later identity.
  const identity = useMemo(() => ({ key, userId }), [key, userId])
  const sessionRef = useRef(null)
  const active = useRef(identity)
  useLayoutEffect(() => { active.current = identity }, [identity])

  const commit = useCallback((next) => {
    if (active.current !== identity || sessionRef.current?.identity !== identity) return
    sessionRef.current.prefs = next
    setPrefs(next)
    try { window.localStorage.setItem(key, serializePrefs(next)) } catch { /* אחסון חסום או מלא */ }
  }, [key, identity])

  const flush = useCallback(async (opts) => {
    const session = sessionRef.current
    if (active.current !== identity || session?.identity !== identity || session.flushing || session.rev === null || !userId) return
    session.flushing = true
    setSync('syncing')
    try {
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
        const sent = session.pending.length
        const { status, json } = await request('PUT', { prefs: session.prefs, rev: session.rev }, opts)
        if (active.current !== identity || sessionRef.current !== session) return
        if (status === 200 && json?.ok) {
          session.rev = json.rev
          session.pending.splice(0, sent)
          session.dirtyMigration = false
          if (session.pending.length === 0) { setSync('synced'); return }
          continue
        }
        if (status === 409 && json?.prefs) {
          // rebase: מצב החשבון הנוכחי + השינויים המקומיים שעוד לא נשמרו
          session.rev = json.rev
          commit(session.pending.reduce((p, fn) => parsePrefs(fn(p)), parsePrefs(json.prefs)))
          if (session.pending.length === 0) { setSync('synced'); return }
          continue
        }
        break
      }
      setSync('offline')
    } catch {
      if (active.current === identity && sessionRef.current === session) setSync('offline')
    } finally {
      session.flushing = false
    }
  }, [userId, commit, identity])

  const schedule = useCallback(() => {
    if (active.current !== identity || sessionRef.current?.identity !== identity || sessionRef.current.rev === null || !userId) return
    clearTimeout(sessionRef.current.timer)
    sessionRef.current.timer = setTimeout(() => { flush() }, FLUSH_DELAY_MS)
  }, [userId, flush, identity])

  useEffect(() => {
    let cancelled = false
    sessionRef.current = { identity, prefs: defaultPrefs(), rev: null, pending: [], timer: null, flushing: false, dirtyMigration: false }
    const session = sessionRef.current
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Reset readiness when the external account changes.
    setSettled(false)
    setSync('local')
    let stored = null
    try { stored = window.localStorage.getItem(key) } catch { /* אחסון חסום */ }
    const local = parsePrefs(stored)
    session.prefs = local
    setPrefs(local)
    setReady(true)
    if (!userId || typeof fetch !== 'function') { setSettled(true); return undefined }
    request('GET').then(({ status, json }) => {
      if (cancelled) return
      if (status === 200 && json?.ok && Number.isInteger(json.rev) && json.prefs && typeof json.prefs === 'object') {
        session.rev = json.rev
        if (json.rev > 0) {
          commit(session.pending.reduce((p, fn) => parsePrefs(fn(p)), parsePrefs(json.prefs)))
          setSync('synced')
          if (session.pending.length) schedule()
        } else if (stored !== null && serializePrefs(session.prefs) !== serializePrefs(defaultPrefs())) {
          session.dirtyMigration = true
          schedule()
        } else {
          setSync('synced')
          if (session.pending.length) schedule()
        }
      } else {
        setSync('offline')
      }
    }).catch(() => { if (!cancelled) setSync('offline') }).finally(() => { if (!cancelled) setSettled(true) })
    return () => {
      cancelled = true
      clearTimeout(session.timer)
      // שינוי שעוד לא נשלח לא הולך לאיבוד: שליחה אחרונה (best-effort) ביציאה מהעמוד
      if (active.current === identity && session.rev !== null && (session.pending.length || session.dirtyMigration)) flush({ keepalive: true })
    }
  }, [key, userId, commit, schedule, flush, identity])

  const update = useCallback((fn) => {
    if (active.current !== identity || sessionRef.current?.identity !== identity) return
    const next = parsePrefs(fn(sessionRef.current.prefs))
    sessionRef.current.pending.push(fn)
    commit(next)
    schedule()
  }, [commit, schedule, identity])

  return { prefs, update, ready, settled, sync }
}
