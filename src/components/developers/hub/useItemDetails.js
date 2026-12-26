'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

/** כתובת בקשת הפרטים — kind: issue | pr (הבדיקה האמיתית בשרת; כאן רק בניית כתובת בטוחה) */
export function detailsUrl(item) {
  const q = new URLSearchParams({ kind: item.kind, repo: item.repo, number: String(item.number) })
  return `/api/developers/hub/item?${q}`
}

/**
 * טעינה עצלה של פרטי פריט לחלונית הפרטים: רק כשנבחר פריט, בקשה אחת לפריט (נשמרת בזיכרון העמוד), ביטול בקשה כשעוברים
 * לפריט אחר או סוגרים. status: idle | loading | ready | notfound | error.
 * "notfound" מכסה גם פריט שאין הרשאה אליו (השרת לא מבחין).
 * @param {{ kind: string, repo: string, number: number, key: string } | null} item
 * @param {number} [reloadToken]  מספר שעולה כשצריך לטעון מחדש (שינוי מוצלח)
 */
export function useItemDetails(item, reloadToken = 0) {
  const cache = useRef(new Map())
  const lastToken = useRef(reloadToken)
  const [state, setState] = useState({ status: 'idle', details: null, error: null })
  const [attempt, setAttempt] = useState(0)
  const key = item?.key ?? null

  useEffect(() => {
    if (!item) return undefined
    // אחרי שינוי דרך הניהול הישיר — תגובות והיסטוריה השתנו, ולכן טוענים מחדש (reloadToken עולה בכל שינוי מוצלח)
    if (lastToken.current !== reloadToken) { lastToken.current = reloadToken; cache.current.clear() }
    const cached = cache.current.get(key)
    if (cached) { setState({ status: 'ready', details: cached, error: null }); return undefined }
    const controller = new AbortController()
    setState({ status: 'loading', details: null, error: null })
    ;(async () => {
      try {
        const res = await fetch(detailsUrl(item), { signal: controller.signal, headers: { accept: 'application/json' }, credentials: 'same-origin' })
        if (controller.signal.aborted) return
        if (res.status === 404) return setState({ status: 'notfound', details: null, error: null })
        const body = await res.json().catch(() => null)
        if (controller.signal.aborted) return
        if (!res.ok || !body?.details) return setState({ status: 'error', details: null, error: body?.message || 'הטעינה נכשלה.' })
        cache.current.set(key, body.details)
        setState({ status: 'ready', details: body.details, error: null })
      } catch (error) {
        if (!controller.signal.aborted && error?.name !== 'AbortError') setState({ status: 'error', details: null, error: 'הטעינה נכשלה. בדקו את החיבור ונסו שוב.' })
      }
    })()
    return () => controller.abort()
    // item משתנה רק לפי key (אובייקט חדש לכל רינדור)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt, reloadToken])

  const retry = useCallback(() => { cache.current.delete(key); setAttempt((n) => n + 1) }, [key])
  return { ...state, retry }
}
