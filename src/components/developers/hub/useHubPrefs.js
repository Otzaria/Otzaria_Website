'use client'

import { useCallback, useEffect, useState } from 'react'
import { defaultPrefs, parsePrefs, prefsKey, serializePrefs } from '@/lib/devhub/hub/views'

/**
 * העדפות אישיות של מרכז העבודה (צפיפות, עמודות, קבוצות, מועדפים, תצוגות שמורות) ב-localStorage של הדפדפן, לפי משתמש.
 * ברינדור הראשון — ברירת מחדל (כמו בשרת); הטעינה מהאחסון אחרי ה-hydration. כישלון אחסון (מצב פרטי, מכסה) לא שובר:
 * ההעדפות נשארות בזיכרון לאורך העמוד. אין כאן שום קריאה לשרת.
 * @param {string|null|undefined} userId
 * @returns {{ prefs: ReturnType<typeof defaultPrefs>, update: (fn: (p: ReturnType<typeof defaultPrefs>) => ReturnType<typeof defaultPrefs>) => void, ready: boolean }}
 */
export function useHubPrefs(userId) {
  const key = prefsKey(userId)
  const [prefs, setPrefs] = useState(defaultPrefs)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let stored = null
    try { stored = window.localStorage.getItem(key) } catch { /* אחסון חסום */ }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage לא קיים ברינדור השרת; קריאה בעליה מונעת hydration mismatch
    setPrefs(parsePrefs(stored))
    setReady(true)
  }, [key])

  const update = useCallback((fn) => {
    setPrefs((current) => {
      const next = parsePrefs(fn(current))
      try { window.localStorage.setItem(key, serializePrefs(next)) } catch { /* אחסון חסום או מלא */ }
      return next
    })
  }, [key])

  return { prefs, update, ready }
}
