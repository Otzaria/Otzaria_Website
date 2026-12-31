'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { loadSettings, saveSettings } from './aiAdminApi'

/**
 * ההגדרות של מערכת ה-AI, משותפות ללשוניות "מודלים", "ספק API", "מאגרים" ו"כללי".
 * save(patch) — שולח רק את מה שהלשונית שינתה, עם expectedUpdatedAt (עדכון מותנה בשרת). כשמנהל אחר שמר
 * בינתיים (409, code=conflict) — ההגדרות נטענות מחדש, והשגיאה נזרקת לקורא כדי שיציג אותה.
 * replace(settings) — אחרי פעולה שמחזירה הגדרות מעודכנות (מפתח, בדיקת חיבור).
 */
export function useAiSettings() {
  const [settings, setSettings] = useState(null)
  const [error, setError] = useState(null)
  const current = useRef(null)
  useEffect(() => { current.current = settings }, [settings])

  const reload = useCallback(async () => {
    setError(null)
    try {
      const data = await loadSettings()
      setSettings(data.settings)
    } catch (err) {
      setError(err)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    loadSettings()
      .then((data) => { if (!cancelled) setSettings(data.settings) })
      .catch((err) => { if (!cancelled) setError(err) })
    return () => { cancelled = true }
  }, [])

  const save = useCallback(async (patch) => {
    try {
      const data = await saveSettings({ ...patch, expectedUpdatedAt: current.current?.updatedAt || undefined })
      setSettings(data.settings)
      return data.settings
    } catch (err) {
      if (err?.code === 'conflict') {
        try {
          const fresh = await loadSettings()
          setSettings(fresh.settings)
        } catch {
          /* השגיאה המקורית מוצגת בכל מקרה */
        }
      }
      throw err
    }
  }, [])

  return { settings, error, reload, save, replace: setSettings }
}
