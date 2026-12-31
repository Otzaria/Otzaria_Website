'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

const SAVE_DELAY_MS = 400

function readDraft(key) {
  try {
    return window.localStorage.getItem(key) || ''
  } catch {
    return ''
  }
}

/** שמירה (או מחיקה כשאין טקסט). חריגות של localStorage (גלישה פרטית, מכסה מלאה) נבלעות */
function writeDraft(key, value) {
  try {
    if (!value || !value.trim()) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, value)
  } catch {
    // אין איפה לשמור — הטיוטה פשוט לא תשרוד רענון
  }
}

/**
 * טיוטת הודעה ששורדת רענון וניווט: נטענת מ-localStorage בטעינה ובהחלפת מפתח, נשמרת אחרי הפסקה
 * בהקלדה (~400ms), ביציאה מהעמוד (pagehide) ובפירוק הרכיב. טקסט ריק מוחק את הרשומה; clear() מוחק מיד.
 * בטוח ל-SSR: אין גישה ל-window בזמן רינדור (בטעינה הראשונה הערך ריק עד שה-effect קורא את הטיוטה).
 *
 * @param {string} key — למשל 'ai-chat:draft:new' או 'ai-chat:draft:<conversationId>'
 * @returns {[string, (value: string | ((prev: string) => string)) => void, (targetKey?: string) => void]}
 */
export function useDraft(key) {
  // הערך שמור יחד עם המפתח שאליו הוא שייך — אחרי החלפת מפתח לא מוצגת לרגע טיוטה של שיחה אחרת
  const [state, setState] = useState({ key, value: '' })
  const value = state.key === key ? state.value : ''
  const keyRef = useRef(key)
  const valueRef = useRef(value)
  const dirtyRef = useRef(false)
  const timerRef = useRef(null)

  const flush = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    if (!dirtyRef.current) return
    dirtyRef.current = false
    writeDraft(keyRef.current, valueRef.current)
  }, [])

  // טעינה בהחלפת מפתח; לפני כן — שמירת מה שנשאר מהמפתח הקודם
  useEffect(() => {
    keyRef.current = key
    const restored = readDraft(key)
    valueRef.current = restored
    dirtyRef.current = false
    // eslint-disable-next-line react-hooks/set-state-in-effect -- הטיוטה נקראת מ-localStorage, שאינו קיים ברינדור השרת — קריאה בעליה מונעת hydration mismatch
    setState({ key, value: restored })
    return () => flush()
  }, [key, flush])

  useEffect(() => {
    window.addEventListener('pagehide', flush)
    return () => window.removeEventListener('pagehide', flush)
  }, [flush])

  const setValue = useCallback(
    (next) => {
      const resolved = typeof next === 'function' ? next(valueRef.current) : next
      const text = typeof resolved === 'string' ? resolved : String(resolved ?? '')
      valueRef.current = text
      dirtyRef.current = true
      setState({ key: keyRef.current, value: text })
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(flush, SAVE_DELAY_MS)
    },
    [flush]
  )

  // targetKey — מחיקת טיוטה של מפתח מסוים: שליחה שבזמנה המפתח התחלף (שיחה חדשה שקיבלה מזהה וניווט)
  // מוחקת את הטיוטה שממנה נשלחה ההודעה, ולא את זו של המפתח החדש
  const clear = useCallback((targetKey) => {
    const target = typeof targetKey === 'string' ? targetKey : keyRef.current
    if (target === keyRef.current) {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      dirtyRef.current = false
      valueRef.current = ''
      setState({ key: target, value: '' })
    }
    writeDraft(target, '')
  }, [])

  return [value, setValue, clear]
}

export default useDraft
