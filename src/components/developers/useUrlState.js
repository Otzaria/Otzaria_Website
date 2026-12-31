'use client'

import { useCallback, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'

const MAX_LENGTH = 200

/** הפרמטרים של הכתובת הנוכחית: מ-Next (תואם ל-SSR), ואם אין הקשר ראוטר (בדיקות, רינדור מבודד) — מ-window */
function currentParams(fromNext) {
  if (fromNext) return fromNext
  return new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search)
}

/**
 * מסנן אחד של רשימה (חיפוש, מאגר, תחום, מיון...) ששורד רענון ושיתוף קישור: מתנהג כמו useState, אבל הערך ההתחלתי נקרא מהכתובת,
 * וכל שינוי נכתב לכתובת במקום (history.replaceState — בלי טעינה מחדש מהשרת ובלי להוסיף שורה להיסטוריה). ערך ברירת המחדל לא נכתב.
 * ערך לא תקין בכתובת (לא ברשימת allowed, או ארוך מדי) מתעלמים ממנו וחוזרים לברירת המחדל.
 *
 * @template T
 * @param {string} key שם הפרמטר בכתובת
 * @param {T} initial ברירת המחדל: מחרוזת, null (אין בחירה) או false (מתג)
 * @param {{ allowed?: readonly string[] }} [opts] allowed — ערכים חוקיים (למיון ולבוררים עם רשימה סגורה)
 * @returns {[T, (next: T | ((prev: T) => T)) => void]}
 */
export function useUrlState(key, initial, { allowed } = {}) {
  const fromNext = useSearchParams()
  const isBool = typeof initial === 'boolean'
  const [value, setValue] = useState(() => {
    const raw = currentParams(fromNext).get(key)
    if (raw == null) return initial
    if (isBool) return raw === '1' ? true : raw === '0' ? false : initial
    if (raw.length > MAX_LENGTH || (allowed && !allowed.includes(raw))) return initial
    return raw
  })

  const latest = useRef(value)

  // הכתיבה לכתובת מחוץ ל-updater של React: ה-router של Next מתעדכן ב-replaceState, ואסור לעשות זאת בזמן רינדור
  const set = useCallback((next) => {
    const resolved = typeof next === 'function' ? next(latest.current) : next
    latest.current = resolved
    setValue(resolved)
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    const isDefault = resolved === initial || resolved === '' || resolved == null
    if (isDefault) url.searchParams.delete(key)
    else url.searchParams.set(key, isBool ? (resolved ? '1' : '0') : String(resolved))
    const href = `${url.pathname}${url.search}${url.hash}`
    if (href !== `${window.location.pathname}${window.location.search}${window.location.hash}`) window.history.replaceState(window.history.state, '', href)
  }, [key, initial, isBool])

  return [value, set]
}
