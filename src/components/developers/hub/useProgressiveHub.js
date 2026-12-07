'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { applyCi, applyMore, failCi, failMore, pendingCi, startProgress, summarize } from '@/lib/devhub/hub/progressive'

const MORE_URL = '/api/developers/hub/more'
const MAX_ROUNDS = 200

/**
 * טעינה מדורגת של מסך כל האיסויים / כל ה-PR (§44): השרת מחזיר שלב ראשון מהיר (עמוד קטן לכל מאגר), וכאן ממשיכים ברקע עד השלמה —
 * עמודים נוספים ומצב ה-CI של PR מקושרים — וממזגים (lib/devhub/hub/progressive). הרשימה מסומנת חלקית (partial + סיבה) בכל שלב
 * עד שכל ההמשכים הסתיימו בהצלחה; כשל בבקשה משאיר אותה חלקית עם הסבר, ולא "שלמה".
 *
 * ביטול בקשות שהתיישנו: כשנתוני השרת מתחלפים (version — טעינה מחדש אחרי שינוי מצב/ארכיון), כשהרכיב נסגר, או כש-enabled=false
 * (המסך ממתין לטעינה מחדש) — הבקשה שבדרך מבוטלת (AbortController) ותשובתה נזרקת.
 * @param {{ kind: 'issues'|'prs', serverState: { state: string, includeArchived: boolean }, base: object, version: string,
 *   limits: { maxPages: number, maxItems: number }, enabled?: boolean, fetchImpl?: typeof fetch }} p
 */
export function useProgressiveHub({ kind, serverState, base, version, limits, enabled = true, fetchImpl = (...args) => fetch(...args) }) {
  const initial = useMemo(() => startProgress(base), [base, version]) // eslint-disable-line react-hooks/exhaustive-deps -- הנתונים הראשוניים מתחלפים רק יחד עם version
  const [live, setLive] = useState(null)
  const progress = live?.version === version ? live.progress : initial
  const latest = useRef(progress)
  useEffect(() => { latest.current = progress })
  const { state, includeArchived } = serverState
  const needsMore = Boolean(progress.continuation || pendingCi(progress).length)

  useEffect(() => {
    if (!enabled) return undefined
    let p = latest.current
    if (!p.continuation && !pendingCi(p).length) return undefined
    const controller = new AbortController()
    ;(async () => {
      for (let round = 0; round < MAX_ROUNDS && (p.continuation || pendingCi(p).length); round += 1) {
        const ciRepos = pendingCi(p)
        const body = { kind, state, includeArchived, ciRepos, loaded: p.items.size }
        if (p.continuation) body.continuation = p.continuation
        try {
          const res = await fetchImpl(MORE_URL, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, credentials: 'same-origin', signal: controller.signal, body: JSON.stringify(body) })
          const json = res.ok ? await res.json().catch(() => null) : null
          if (controller.signal.aborted) return
          if (!json?.data) throw new Error('more failed')
          p = applyCi(applyMore(p, json.data), json.data.ci, ciRepos)
        } catch {
          if (controller.signal.aborted) return
          p = failCi(p.continuation ? failMore(p) : p, ciRepos)
          setLive({ version, progress: p })
          return
        }
        setLive({ version, progress: p })
      }
    })()
    return () => controller.abort()
    // מתחדש רק כשנתוני השרת מתחלפים או כשההפעלה משתנה; ההתקדמות עצמה נשמרת ב-latest
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, enabled, needsMore])

  const view = useMemo(() => summarize(progress, limits), [progress, limits])
  return view
}
