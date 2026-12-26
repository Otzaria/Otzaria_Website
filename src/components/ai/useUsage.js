'use client'

import { useCallback, useEffect, useState } from 'react'

const FALLBACK_ERROR = 'לא הצלחנו לטעון את נתוני השימוש'

/**
 * טעינת נתוני המכסה מ-GET /api/ai/usage. refresh() טוען מחדש; ביטול בקשה בניתוק.
 * @param {{ enabled?: boolean }} [options]
 * @returns {{ quota: object | null, loading: boolean, error: string | null, refresh: () => void }}
 */
export function useUsage({ enabled = true } = {}) {
  const [quota, setQuota] = useState(null)
  const [loading, setLoading] = useState(enabled)
  const [error, setError] = useState(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (!enabled) return undefined
    const controller = new AbortController()
    ;(async () => {
      try {
        const res = await fetch('/api/ai/usage', { cache: 'no-store', signal: controller.signal })
        let data = null
        try {
          data = await res.json()
        } catch {
          data = null
        }
        if (controller.signal.aborted) return
        if (!res.ok || !data?.quota) {
          setError(typeof data?.error === 'string' && data.error ? data.error : FALLBACK_ERROR)
        } else {
          setQuota(data.quota)
        }
      } catch (e) {
        if (controller.signal.aborted || e?.name === 'AbortError') return
        setError(FALLBACK_ERROR)
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    })()
    return () => controller.abort()
  }, [enabled, tick])

  const refresh = useCallback(() => {
    setLoading(true)
    setError(null)
    setTick((t) => t + 1)
  }, [])

  return { quota, loading, error, refresh }
}

export default useUsage
