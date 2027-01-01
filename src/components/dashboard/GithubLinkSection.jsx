'use client'

import { useCallback, useEffect, useState } from 'react'
import { useDialog } from '@/components/providers/DialogContext'

// קישור חשבון GitHub (אופציונלי) בלוח הבקרה. כשהפיצ'ר כבוי ה-API מחזיר 404 והרכיב לא מוצג כלל.
// הקישור הוא זהות משנית בלבד: לא משמש להתחברות ולא מעניק הרשאות באתר או ב-GitHub.

export const GITHUB_LINK_MESSAGES = {
  linked: 'חשבון GitHub קושר בהצלחה.',
  state: 'בקשת הקישור פגה או אינה תקינה. נסו שוב.',
  cancelled: 'הקישור בוטל.',
  github: 'לא ניתן היה לאמת את חשבון ה-GitHub. נסו שוב מאוחר יותר.',
  taken: 'חשבון GitHub זה כבר מקושר למשתמש אחר באתר.',
  other_linked: 'לחשבון שלך כבר מקושר חשבון GitHub אחר. יש לנתק אותו קודם.',
  no_user: 'החשבון לא נמצא. התחברו מחדש ונסו שוב.',
}

function readOutcomeFromUrl() {
  if (typeof window === 'undefined') return null
  const params = new URLSearchParams(window.location.search)
  const github = params.get('github')
  if (!github) return null
  const key = github === 'linked' ? 'linked' : params.get('reason')
  params.delete('github')
  params.delete('reason')
  const qs = params.toString()
  window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`)
  return {
    ok: github === 'linked',
    text: GITHUB_LINK_MESSAGES[key] || GITHUB_LINK_MESSAGES.github,
  }
}

export default function GithubLinkSection({ showUnavailable = false } = {}) {
  const { showConfirm } = useDialog()
  const [status, setStatus] = useState(null)
  const [loading, setLoading] = useState(true)
  const [failure, setFailure] = useState(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/user/github', { cache: 'no-store' })
      setStatus(res.ok ? await res.json() : null)
      setFailure(res.ok ? null : res.status === 404 ? 'disabled' : 'unavailable')
    } catch {
      setStatus(null)
      setFailure('unavailable')
    } finally { setLoading(false) }
  }, [])

  useEffect(() => {
    const outcome = readOutcomeFromUrl()
    // eslint-disable-next-line react-hooks/set-state-in-effect -- תוצאה חד-פעמית מכתובת ההפניה
    if (outcome) setNotice(outcome)
    load()
  }, [load])

  const startLink = async () => {
    setBusy(true)
    try {
      const res = await fetch('/api/user/github/link', { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data.url) {
        window.location.assign(data.url)
        return
      }
      setNotice({ ok: false, text: data.error || GITHUB_LINK_MESSAGES.github })
    } catch {
      setNotice({ ok: false, text: GITHUB_LINK_MESSAGES.github })
    }
    setBusy(false)
  }

  const doUnlink = async () => {
    setBusy(true)
    try {
      const res = await fetch('/api/user/github', { method: 'DELETE' })
      setNotice(res.ok
        ? { ok: true, text: 'הקישור לחשבון GitHub נותק.' }
        : { ok: false, text: 'הניתוק נכשל. נסו שוב.' })
      await load()
    } catch {
      setNotice({ ok: false, text: 'הניתוק נכשל. נסו שוב.' })
    }
    setBusy(false)
  }

  if (!status) {
    if (!showUnavailable) return null
    return <section className="rounded-2xl border border-outline-variant p-5" aria-labelledby="github-link-unavailable-title">
      <h2 id="github-link-unavailable-title" className="text-title-lg">קישור חשבון GitHub</h2>
      <p role="status" className="mt-2 text-body-md">{loading ? 'בודק את מצב החשבון…' : failure === 'disabled' ? 'קישור החשבון עדיין לא זמין: פרטי OAuth חסרים בשרת או שהיכולת כבויה. אין צורך ליצור חשבון נוסף.' : 'לא הצלחנו לבדוק את מצב הקישור. נסו שוב.'}</p>
      {!loading && failure !== 'disabled' && <button type="button" onClick={load} className="mt-3 rounded border border-outline-variant px-3 py-2">בדיקה מחדש</button>}
    </section>
  }

  return (
    <section className="glass-strong p-8 rounded-2xl mb-8" aria-labelledby="github-link-title">
      <h2 id="github-link-title" className="text-2xl font-bold mb-2 text-on-surface">חשבון GitHub מקושר</h2>
      <p className="text-sm text-on-surface/70 mb-4">
        קישור אופציונלי לזיהוי בלבד. הוא אינו משמש להתחברות לאתר ואינו מעניק הרשאות באתר או ב-GitHub.
      </p>

      {notice && (
        <p role="status" className={`mb-4 text-sm ${notice.ok ? 'text-success-600' : 'text-danger-600'}`}>
          {notice.text}
        </p>
      )}

      {status.linked ? (
        <div className="flex flex-wrap items-center gap-4">
          <span className="text-on-surface">
            מקושר ל-<span dir="ltr" className="font-medium">@{status.login}</span>
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() => showConfirm('ניתוק חשבון GitHub', 'לנתק את חשבון ה-GitHub מהחשבון שלך באתר?', doUnlink, 'ניתוק')}
            className="px-4 py-2 rounded-lg border border-danger-600 text-danger-600 hover:bg-danger-600/10 disabled:opacity-50"
          >
            ניתוק
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={startLink}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-primary text-on-primary hover:bg-accent disabled:opacity-50"
        >
          <span className="material-symbols-outlined">link</span>
          <span>קישור חשבון GitHub</span>
        </button>
      )}
    </section>
  )
}
