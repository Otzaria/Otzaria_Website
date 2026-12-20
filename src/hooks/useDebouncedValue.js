'use client'

import { useEffect, useState } from 'react'

/**
 * הערך, באיחור: מתעדכן רק אחרי ש-value לא השתנה במשך delayMs. כל שינוי בזמן ההמתנה מתחיל
 * את הספירה מחדש. שימושי לחישוב/רינדור כבד שתלוי בטקסט שמוקלד (למשל תצוגה מקדימה של ספר שלם).
 *
 * @template T
 * @param {T} value
 * @param {number} delayMs
 * @returns {T}
 */
export default function useDebouncedValue(value, delayMs) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs)
    return () => clearTimeout(timer)
  }, [value, delayMs])
  return debounced
}
